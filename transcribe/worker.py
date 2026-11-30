"""TLIS transcription worker (Prepisovňa).

Pulls one episode at a time from the curator, transcribes it with faster-whisper and sends the text back as it goes.
It knows nothing but the curator's API, so the same image runs anywhere that can reach the curator:

    POST {CURATOR_URL}/api/transcribe/worker/claim   -> a job, or 204 (paused / nothing to do / someone else is working)
    GET  {CURATOR_URL}{job.audio}                    -> the audio file
    POST {CURATOR_URL}/api/transcribe/worker/report  -> progress + new sentences, then done / failed;
                                                        the answer {pause, cancel} tells it to wait or to drop the job

Environment:
    CURATOR_URL    e.g. http://scheduler:3000 (same stack) or https://curator.tlis.sk
    WORKER_TOKEN   the curator's TRANSCRIBE_TOKEN (or SCHEDULER_TOKEN)
    WORKER_NAME    shown in the UI (default: the host name)
    DEVICE         cpu (default) | cuda
    COMPUTE_TYPE   int8 (default on cpu) | float16 (cuda) ...
    CPU_THREADS    default 3
    BEAM_SIZE      default 5
    MODEL_DIR      where models are cached (default /models, a volume)

Every word gets its own start/end. Sentences are built from the words: a sentence ends at . ? ! … or at a pause.
Music and silence are skipped by voice detection (Silero VAD); singing can still slip through as "speech".
"""
import json
import os
import socket
import sys
import tempfile
import time
import urllib.error
import urllib.request

from faster_whisper import WhisperModel

BASE = os.environ.get("CURATOR_URL", "http://scheduler:3000").rstrip("/")
TOKEN = os.environ.get("WORKER_TOKEN") or os.environ.get("SCHEDULER_TOKEN", "")
NAME = os.environ.get("WORKER_NAME") or socket.gethostname()
DEVICE = os.environ.get("DEVICE", "cpu")
COMPUTE = os.environ.get("COMPUTE_TYPE") or ("int8" if DEVICE == "cpu" else "float16")
THREADS = int(os.environ.get("CPU_THREADS", "3"))
BEAM = int(os.environ.get("BEAM_SIZE", "5"))
MODEL_DIR = os.environ.get("MODEL_DIR", "/models")

IDLE_POLL = 15  # seconds between "anything to do?" when idle
REPORT_EVERY = 10  # seconds between progress reports while working
SENTENCE_GAP = 1.5  # a pause this long (seconds) ends a sentence
SENTENCE_MAX_WORDS = 60
ENDINGS = (".", "?", "!", "…")


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def call(path, body=None, timeout=60):
    """POST json -> parsed json, or None for 204."""
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(body or {}).encode(),
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        if r.status == 204:
            return None
        return json.loads(r.read().decode() or "null")


def call_retry(path, body, minutes=15):
    """The curator restarts on every deploy: keep trying for a while before giving the job up."""
    until = time.time() + minutes * 60
    delay = 3
    while True:
        try:
            return call(path, body)
        except urllib.error.HTTPError as e:
            if e.code in (400, 401, 403, 404):
                raise
            err = e
        except Exception as e:  # noqa: BLE001  (connection refused, timeout, bad gateway …)
            err = e
        if time.time() > until:
            raise err
        log("curator not reachable, retrying:", err)
        time.sleep(delay)
        delay = min(30, delay * 2)


def download(path, dest):
    req = urllib.request.Request(BASE + path, headers={"Authorization": f"Bearer {TOKEN}"})
    with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
    return os.path.getsize(dest)


class Sentences:
    """Groups words into sentences. A word is (text, start s, end s, probability)."""

    def __init__(self):
        self.cur = []
        self.out = []

    def add(self, text, start, end, prob):
        text = text.strip()
        if not text:
            return
        if self.cur and (start - self.cur[-1][2] > SENTENCE_GAP or len(self.cur) >= SENTENCE_MAX_WORDS):
            self.flush()
        self.cur.append((text, start, end, prob))
        if text.endswith(ENDINGS):
            self.flush()

    def flush(self):
        if not self.cur:
            return
        w = self.cur
        self.out.append({
            "s": int(w[0][1] * 1000),
            "e": int(w[-1][2] * 1000),
            "t": " ".join(x[0] for x in w),
            "w": [[x[0], int(x[1] * 1000), int(x[2] * 1000), int(round((x[3] or 0) * 100))] for x in w],
        })
        self.cur = []

    def take(self):
        out, self.out = self.out, []
        return out


class Cancelled(Exception):
    pass


_model = {"name": None, "obj": None}


def model_for(name):
    if _model["name"] != name:
        _model["obj"] = None  # free the old one first: two models do not fit in memory
        log(f"loading model {name} ({DEVICE}, {COMPUTE}, {THREADS} threads)")
        _model["obj"] = WhisperModel(name, device=DEVICE, compute_type=COMPUTE, cpu_threads=THREADS, download_root=MODEL_DIR)
        _model["name"] = name
    return _model["obj"]


def run(job):
    job_id = job["jobId"]
    log(f"job {job_id}: {job['title']} ({job['model']})")
    sent = 0  # sentences already delivered
    work = 0.0  # seconds spent working (pauses not counted)
    state = {"duration": 0, "speech": 0, "progress": 0}

    def report(kind, sentences=(), **extra):
        nonlocal sent
        body = {
            "jobId": job_id, "worker": NAME, "state": kind, "fromIdx": sent, "sentences": list(sentences),
            "durationSec": int(state["duration"]), "speechSec": int(state["speech"]), "progressSec": int(state["progress"]),
            "workSec": int(work), **extra,
        }
        ans = call_retry("/api/transcribe/worker/report", body) or {}
        sent += len(sentences)
        if ans.get("cancel"):
            raise Cancelled()
        return ans

    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "audio")
        size = download(job["audio"], path)
        log(f"downloaded {size / 1e6:.0f} MB")
        model = model_for(job["model"])
        t0 = time.time()
        segments, info = model.transcribe(
            path,
            language=job.get("language") or "sk",
            beam_size=BEAM,
            word_timestamps=True,
            vad_filter=True,  # skip music and silence
            vad_parameters={"min_silence_duration_ms": 700},
            condition_on_previous_text=False,  # stops one hallucination from spreading over the next minutes
        )
        state["duration"] = info.duration
        state["speech"] = getattr(info, "duration_after_vad", info.duration)
        work += time.time() - t0
        report("progress")

        sentences = Sentences()
        last = time.time()
        tick = time.time()
        for seg in segments:  # a generator: the work happens here, one segment at a time
            now = time.time()
            work += now - tick
            for w in seg.words or []:
                sentences.add(w.word, w.start, w.end, w.probability)
            if not seg.words and seg.text.strip():
                sentences.add(seg.text, seg.start, seg.end, 0)
                sentences.flush()
            state["progress"] = seg.end
            if now - last >= REPORT_EVERY:
                ans = report("progress", sentences.take())
                while ans.get("pause"):  # paused in the UI: hold here, keep the job, keep saying we are alive
                    time.sleep(REPORT_EVERY)
                    ans = report("progress")
                last = time.time()
            tick = time.time()
        sentences.flush()
        state["progress"] = state["duration"]
        report("done", sentences.take(), language=info.language)
        speed = state["duration"] / work if work else 0
        log(f"job {job_id} done: {state['duration'] / 60:.0f} min of audio in {work / 60:.0f} min ({speed:.2f}x), speech {state['speech'] / 60:.0f} min")


def main():
    if not TOKEN:
        sys.exit("WORKER_TOKEN is not set")
    try:
        os.nice(10)  # the live stream on the same host always goes first
    except OSError:
        pass
    log(f"worker {NAME} -> {BASE} ({DEVICE}, {THREADS} threads)")
    while True:
        try:
            job = call("/api/transcribe/worker/claim", {"worker": NAME, "device": DEVICE, "threads": THREADS})
        except Exception as e:  # noqa: BLE001
            log("claim failed:", e)
            job = None
        if not job:
            time.sleep(IDLE_POLL)
            continue
        try:
            run(job)
        except Cancelled:
            log(f"job {job['jobId']} was taken away (removed from the queue or given to someone else)")
        except Exception as e:  # noqa: BLE001
            log(f"job {job['jobId']} failed:", repr(e))
            try:
                call("/api/transcribe/worker/report", {"jobId": job["jobId"], "worker": NAME, "state": "failed", "error": repr(e)})
            except Exception as e2:  # noqa: BLE001
                log("could not report the failure:", e2)
            time.sleep(IDLE_POLL)


if __name__ == "__main__":
    main()

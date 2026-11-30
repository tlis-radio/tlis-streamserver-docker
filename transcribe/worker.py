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
    MODEL_DIR      where whisper models are cached (default /models, a volume)
    DIAR_THRESHOLD how different two voices must be to count as two speakers (default 0.5; lower = more speakers)

The job says how to work (set in the curator's UI):
    vad       sensitive (default) | strict | off: how eagerly music and silence are skipped. Speech over a music bed
              is easy to mistake for music: "strict" drops it, "sensitive" mostly keeps it, "off" transcribes everything
              (slowest, and whisper may invent text over pure music).
    speakers  true: who speaks when (sherpa-onnx: pyannote segmentation + speaker embeddings, clustered). Speakers are
              numbered S1, S2 … in the order they first speak; names are given in the UI.

Every word gets its own start/end. Sentences are built from the words: a sentence ends at . ? ! …, at a pause, or when
the speaker changes.
"""
import bisect
import json
import os
import socket
import sys
import tempfile
import time
import urllib.error
import urllib.request

from faster_whisper import WhisperModel
from faster_whisper.audio import decode_audio

BASE = os.environ.get("CURATOR_URL", "http://scheduler:3000").rstrip("/")
TOKEN = os.environ.get("WORKER_TOKEN") or os.environ.get("SCHEDULER_TOKEN", "")
NAME = os.environ.get("WORKER_NAME") or socket.gethostname()
DEVICE = os.environ.get("DEVICE", "cpu")
COMPUTE = os.environ.get("COMPUTE_TYPE") or ("int8" if DEVICE == "cpu" else "float16")
THREADS = int(os.environ.get("CPU_THREADS", "3"))
BEAM = int(os.environ.get("BEAM_SIZE", "5"))
MODEL_DIR = os.environ.get("MODEL_DIR", "/models")
DIAR_SEGMENTATION = os.environ.get("DIAR_SEGMENTATION", "/opt/diar/segmentation.onnx")
DIAR_EMBEDDING = os.environ.get("DIAR_EMBEDDING", "/opt/diar/embedding.onnx")
DIAR_THRESHOLD = float(os.environ.get("DIAR_THRESHOLD", "0.5"))

SAMPLE_RATE = 16000
IDLE_POLL = 15  # seconds between "anything to do?" when idle
REPORT_EVERY = 10  # seconds between progress reports while working
SENTENCE_GAP = 1.5  # a pause this long (seconds) ends a sentence
SENTENCE_MAX_WORDS = 60
ENDINGS = (".", "?", "!", "…")

VAD = {
    "strict": {"threshold": 0.5, "min_silence_duration_ms": 700},
    # a low threshold keeps a voice talking over a music bed; the padding keeps the first and last syllables
    "sensitive": {"threshold": 0.2, "min_silence_duration_ms": 1200, "speech_pad_ms": 800},
}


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
    """Groups words into sentences. A word is (text, start s, end s, probability, speaker or None)."""

    def __init__(self):
        self.cur = []
        self.out = []

    def add(self, text, start, end, prob, speaker=None):
        text = text.strip()
        if not text:
            return
        if self.cur:
            last = self.cur[-1]
            changed = speaker is not None and last[4] is not None and speaker != last[4]
            if changed or start - last[2] > SENTENCE_GAP or len(self.cur) >= SENTENCE_MAX_WORDS:
                self.flush()
        self.cur.append((text, start, end, prob, speaker))
        if text.endswith(ENDINGS):
            self.flush()

    def flush(self):
        if not self.cur:
            return
        w = self.cur
        speakers = [x[4] for x in w if x[4] is not None]
        self.out.append({
            "s": int(w[0][1] * 1000),
            "e": int(w[-1][2] * 1000),
            "t": " ".join(x[0] for x in w),
            "sp": max(set(speakers), key=speakers.count) if speakers else None,
            "w": [[x[0], int(x[1] * 1000), int(x[2] * 1000), int(round((x[3] or 0) * 100))] for x in w],
        })
        self.cur = []

    def take(self):
        out, self.out = self.out, []
        return out


class Speakers:
    """Who speaks when. `turns` = [(start s, end s, cluster id)] sorted by start; labels S1, S2 … by first appearance."""

    def __init__(self, turns):
        self.turns = sorted(turns)
        self.starts = [t[0] for t in self.turns]
        self.names = {}

    def raw(self, start, end):
        """The cluster speaking in the middle of [start, end], or the nearest one within a second."""
        if not self.turns:
            return None
        mid = (start + end) / 2
        i = bisect.bisect_right(self.starts, mid) - 1
        best, dist = None, 1.0
        for j in (i - 1, i, i + 1):
            if 0 <= j < len(self.turns):
                s, e, who = self.turns[j]
                d = 0.0 if s <= mid <= e else min(abs(mid - s), abs(mid - e))
                if d < dist or (d == 0.0 and best is None):
                    best, dist = who, d
        return best

    def label(self, who):
        if who is None:
            return None
        if who not in self.names:
            self.names[who] = f"S{len(self.names) + 1}"
        return self.names[who]

    def of_words(self, words):
        """A label per word; a single word attributed to someone else in the middle of a speaker's run is noise."""
        raw = [self.raw(w.start, w.end) for w in words]
        for i in range(1, len(raw) - 1):
            if raw[i - 1] is not None and raw[i - 1] == raw[i + 1] and raw[i] != raw[i - 1]:
                raw[i] = raw[i - 1]
        return [self.label(x) for x in raw]


def diarize(audio, beat):
    """[(start, end, cluster)] for the whole recording. `beat()` is called now and then to keep the job alive."""
    import sherpa_onnx  # imported here: a broken install costs the speakers, not the transcript

    def conf(threads):
        extra = {"num_threads": threads} if threads else {}
        return sherpa_onnx.OfflineSpeakerDiarizationConfig(
            segmentation=sherpa_onnx.OfflineSpeakerSegmentationModelConfig(
                pyannote=sherpa_onnx.OfflineSpeakerSegmentationPyannoteModelConfig(model=DIAR_SEGMENTATION), **extra),
            embedding=sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=DIAR_EMBEDDING, **extra),
            clustering=sherpa_onnx.FastClusteringConfig(num_clusters=-1, threshold=DIAR_THRESHOLD),
            min_duration_on=0.3,
            min_duration_off=0.5,
        )

    try:
        sd = sherpa_onnx.OfflineSpeakerDiarization(conf(THREADS))
    except TypeError:  # an older / newer binding without num_threads
        sd = sherpa_onnx.OfflineSpeakerDiarization(conf(0))

    def progress(done, total):
        beat()
        return 0

    try:
        result = sd.process(audio, callback=progress)
    except TypeError:
        result = sd.process(audio)
    return [(r.start, r.end, r.speaker) for r in result.sort_by_start_time()]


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
    vad = job.get("vad") or "sensitive"
    want_speakers = job.get("speakers", True)
    log(f"job {job_id}: {job['title']} ({job['model']}, vad {vad}, speakers {'on' if want_speakers else 'off'})")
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
        t0 = time.time()
        audio = decode_audio(path, sampling_rate=SAMPLE_RATE)
        state["duration"] = len(audio) / SAMPLE_RATE
        log(f"downloaded {size / 1e6:.0f} MB, {state['duration'] / 60:.0f} min")
        report("progress", phase="speakers" if want_speakers else "text")

        speakers = Speakers([])
        if want_speakers:
            last_beat = [time.time()]

            def beat():
                if time.time() - last_beat[0] >= REPORT_EVERY:
                    last_beat[0] = time.time()
                    work_now = int(work + time.time() - t0)
                    call_retry("/api/transcribe/worker/report", {
                        "jobId": job_id, "worker": NAME, "state": "progress", "fromIdx": 0, "sentences": [],
                        "durationSec": int(state["duration"]), "workSec": work_now, "phase": "speakers"})

            try:
                turns = diarize(audio, beat)
                speakers = Speakers(turns)
                log(f"speakers: {len({t[2] for t in turns})} voices, {len(turns)} turns, {time.time() - t0:.0f} s")
            except Exception as e:  # noqa: BLE001  (the transcript is worth having without speakers)
                log("speaker detection failed, going on without it:", repr(e))

        model = model_for(job["model"])
        options = {
            "language": job.get("language") or "sk",
            "beam_size": BEAM,
            "word_timestamps": True,
            "condition_on_previous_text": False,  # stops one hallucination from spreading over the next minutes
        }
        if vad in VAD:
            options.update(vad_filter=True, vad_parameters=VAD[vad])
        else:  # everything goes to whisper; drop what it invents over long stretches without real speech
            options.update(vad_filter=False, hallucination_silence_threshold=2.0)
        segments, info = model.transcribe(audio, **options)
        state["speech"] = getattr(info, "duration_after_vad", info.duration)
        work += time.time() - t0
        report("progress", phase="text")

        sentences = Sentences()
        last = time.time()
        tick = time.time()
        for seg in segments:  # a generator: the work happens here, one segment at a time
            now = time.time()
            work += now - tick
            words = seg.words or []
            for w, who in zip(words, speakers.of_words(words)):
                sentences.add(w.word, w.start, w.end, w.probability, who)
            if not words and seg.text.strip():
                sentences.add(seg.text, seg.start, seg.end, 0, speakers.label(speakers.raw(seg.start, seg.end)))
                sentences.flush()
            state["progress"] = seg.end
            if now - last >= REPORT_EVERY:
                ans = report("progress", sentences.take(), phase="text")
                while ans.get("pause"):  # paused in the UI: hold here, keep the job, keep saying we are alive
                    time.sleep(REPORT_EVERY)
                    ans = report("progress", phase="paused")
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

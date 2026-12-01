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
    DIAR_THRESHOLD how alike two groups of sentences must be to be merged while sorting out the voices (default 0.15, on
                   embeddings with the recording's mean taken away; higher = more speakers)
    DIAR_SAME      two voices whose raw embeddings are this alike are one person after all (default 0.955; lower = fewer speakers)

A job with kind "relabel" is not a transcription: the text is already there and only "who says it" is decided again.
It brings the sentences' times (the station's jingles already taken out) and, when someone knows it, how many people
speak: the voices are then sorted into exactly that many, instead of guessing the number.

The job says how to work (set in the curator's UI, or per episode):
    vad       sensitive (default) | strict | off: how eagerly music and silence are skipped. Speech over a music bed
              is easy to mistake for music: "strict" drops it, "sensitive" mostly keeps it, "off" transcribes everything
              (slowest, and whisper may invent text over pure music).
    speakers  true: who says which sentence. Each sentence's audio gets a voice embedding (sherpa-onnx), and at the end
              the embeddings are clustered into voices, numbered S1, S2 … in the order they first speak. That costs one
              pass over the speech only, so it is cheap; a sentence that two people share goes to whoever dominates it.

Every word gets its own start/end. Sentences are built from the words: a sentence ends at . ? ! … or at a pause.
"""
import json
import os
import socket
import sys
import tempfile
import time
import urllib.error
import urllib.request

import numpy as np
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
DIAR_EMBEDDING = os.environ.get("DIAR_EMBEDDING", "/opt/diar/embedding.onnx")
DIAR_THRESHOLD = float(os.environ.get("DIAR_THRESHOLD", "0.15"))
DIAR_SAME = float(os.environ.get("DIAR_SAME", "0.955"))

SAMPLE_RATE = 16000
IDLE_POLL = 15  # seconds between "anything to do?" when idle
REPORT_EVERY = 10  # seconds between progress reports while working
SENTENCE_GAP = 1.5  # a pause this long (seconds) ends a sentence
SENTENCE_MAX_WORDS = 60
PIECE_SEC = 300  # how much audio whisper gets at a time (bounds memory; cut at a quiet moment)
GAP_FILL_SEC = 6  # a silence in the text this long, inside a piece, is listened to again on its own
GAP_PASSES = 2  # ...and what that leaves, once more
GAP_MIN_WORDS = 4  # fewer words than this from a second listen are not kept
LISTEN_RETRIES = 3  # how often a stretch is taken up again after whisper died in the middle of it
LISTEN_SKIP_SEC = 2.0  # ...starting this far behind the last thing it heard
GHOST_GAP_SEC = 3.0  # words this far from any other words stand alone
# What whisper says when there is nothing to hear (music, silence): the closing lines of the subtitles it learnt from.
GHOSTS = {"ďakujem", "ďakujem za pozornosť", "ďakujem za pozretie", "ďakujeme", "titulky", "ďakujem ďakujem"}
ENDINGS = (".", "?", "!", "…")
VOICE_MIN_SEC = 0.5  # shorter than this there is no voice to recognise: the sentence takes its neighbour's speaker
VOICE_SEED_SEC = 1.5  # only sentences this long shape the voices; the short ones are assigned afterwards
VOICE_MAX_SEC = 20.0  # the start of a long sentence is enough
VOICE_UNSURE = 0.25  # how much better the best voice must fit than the second for a lone sentence to keep its speaker
VOICE_UNSURE_SEC = 5.0  # ...and only sentences shorter than this are doubted
VOICE_MIN_TOTAL = 8.0  # a "voice" that speaks less than this in total is noise: merged into the nearest real one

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
        # Text without any punctuation (whisper leaves it out on short stretches listened to again) would run on for
        # sixty words: there a capital letter after a breath is taken as the start of a sentence.
        elif (len(self.cur) >= 6 and text[:1].isupper() and start - self.cur[-1][2] >= 0.25
              and not any(c in w[0] for w in self.cur for c in ",.?!…")):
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


class Voices:
    """Who says which sentence: one voice embedding per sentence, clustered into speakers at the end."""

    def __init__(self, audio):
        import sherpa_onnx  # imported here: a broken install costs the speakers, not the transcript

        self.audio = audio
        try:
            conf = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=DIAR_EMBEDDING, num_threads=THREADS)
        except TypeError:
            conf = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=DIAR_EMBEDDING)
        self.extractor = sherpa_onnx.SpeakerEmbeddingExtractor(conf)
        self.items = []  # per sentence, in order: (duration s, unit embedding or None)

    def add(self, start_ms, end_ms):
        dur = (end_ms - start_ms) / 1000
        emb = None
        if dur >= VOICE_MIN_SEC:
            a = int(start_ms / 1000 * SAMPLE_RATE)
            b = int(min(end_ms / 1000, start_ms / 1000 + VOICE_MAX_SEC) * SAMPLE_RATE)
            stream = self.extractor.create_stream()
            stream.accept_waveform(sample_rate=SAMPLE_RATE, waveform=self.audio[a:b])
            stream.input_finished()
            if self.extractor.is_ready(stream):
                v = np.asarray(self.extractor.compute(stream), dtype=np.float32)
                n = float(np.linalg.norm(v))
                if n > 0:
                    emb = v / n
        self.items.append((dur, emb))

    def labels(self, count=None):
        """A label (S1, S2 …, in order of first appearance) per sentence, or None where nothing can be said.

        count = how many people speak, when someone knows: the voices are then merged down to exactly that many
        (guessing the number is what goes wrong: one host reading over a music bed came out as three people).

        Measured on a real interview: raw voice embeddings of one recording are all alike (cosine 0.7–0.95 between any
        two sentences: same room, same microphones), so nothing separates on them. With the recording's mean taken
        away, the two people of an interview sit on opposite sides (cosine −0.9 between them) and one person's
        sentences keep merging down to about 0.2. So: cluster on the centred embeddings, then use the raw ones only to
        ask "are these two the same voice after all" (which also keeps a monologue from being split in two).
        """
        n = len(self.items)
        seeds = [i for i, (d, e) in enumerate(self.items) if e is not None and d >= VOICE_SEED_SEC]
        if len(seeds) < 4 or count == 1:
            return [("S1" if e is not None else None) for _, e in self.items] if n else []
        raw = np.stack([self.items[i][1] for i in seeds])
        weight = np.array([self.items[i][0] for i in seeds], dtype=np.float32)
        mean = raw.mean(axis=0)

        def centred(v):
            x = v - mean
            return x / max(float(np.linalg.norm(x)), 1e-9)

        x = np.stack([centred(v) for v in raw])
        # agglomerative clustering on centroids: keep merging the two most alike groups until none are alike enough
        sums = x * weight[:, None]  # weighted by length
        total = weight.copy()
        group = np.arange(len(seeds))
        cent = sums / np.linalg.norm(sums, axis=1, keepdims=True)
        sim = cent @ cent.T
        np.fill_diagonal(sim, -2)
        alive = np.ones(len(seeds), dtype=bool)
        # With a known count the merging goes all the way down, and the state to keep is the last one that still had
        # `count` real voices (groups that speak long enough): by then the crumbs have joined the voice they belong to.
        best = plain = None

        def snapshot():
            return group.copy(), alive.copy(), sums.copy(), total.copy()

        while alive.sum() > 1:
            if count:
                if int((total[alive] >= VOICE_MIN_TOTAL).sum()) == count:
                    best = snapshot()
                if int(alive.sum()) == count:
                    plain = snapshot()
            i, j = np.unravel_index(int(np.argmax(sim)), sim.shape)
            if not count and sim[i, j] < DIAR_THRESHOLD:
                break
            sums[i] += sums[j]
            total[i] += total[j]
            alive[j] = False
            group[group == j] = i
            cent[i] = sums[i] / np.linalg.norm(sums[i])
            row = cent @ cent[i]
            row[~alive] = -2
            row[i] = -2
            sim[i, :] = row
            sim[:, i] = row
            sim[j, :] = -2
            sim[:, j] = -2
        if count and (best or plain):
            group, alive, sums, total = best or plain
        keep = [int(k) for k in np.where(alive)[0]]
        # groups that barely speak are noise (a laugh, a jingle): only the real ones stay
        real = [k for k in keep if total[k] >= VOICE_MIN_TOTAL] or [keep[int(np.argmax(total[keep]))]]
        if count and not best and plain:
            real = keep  # someone says only a few words: no state had `count` real voices, so simply the last `count` groups
        # two groups whose raw voices are practically identical are one person
        rawc = {}
        for k in real:
            c = (raw[group == k] * weight[group == k][:, None]).sum(axis=0)
            rawc[k] = c / np.linalg.norm(c)
        same = {k: k for k in real}
        for a in real:
            for b in real:
                if not count and a < b and float(rawc[a] @ rawc[b]) >= DIAR_SAME:
                    ra, rb = same[a], same[b]
                    for k in real:
                        if same[k] == rb:
                            same[k] = ra
        people = sorted(set(same.values()))
        voices = []
        for p in people:
            c = sum(sums[k] for k in real if same[k] == p)
            voices.append(c / np.linalg.norm(c))
        voices = np.stack(voices)
        labels, sure = [], []
        for _, e in self.items:
            if e is None:
                labels.append(None)
                sure.append(0.0)
                continue
            score = np.sort(voices @ centred(e))
            labels.append(int(np.argmax(voices @ centred(e))))
            sure.append(float(score[-1] - score[-2]) if len(score) > 1 else 1.0)
        # One short sentence given to someone else in the middle of a person's turn, on a thin margin, is far more
        # often a wrong guess than a real interruption: it goes to the speaker around it.
        for i in range(1, n - 1):
            around = labels[i - 1]
            if (around is not None and around == labels[i + 1] and labels[i] is not None and labels[i] != around
                    and self.items[i][0] < VOICE_UNSURE_SEC and sure[i] < VOICE_UNSURE):
                labels[i] = around
        # a sentence too short to recognise takes the speaker of the sentence before it (or after, at the start)
        for i in range(1, n):
            if labels[i] is None:
                labels[i] = labels[i - 1]
        for i in range(n - 2, -1, -1):
            if labels[i] is None:
                labels[i] = labels[i + 1]
        names = {}
        out = []
        for r in labels:
            if r is not None and r not in names:
                names[r] = f"S{len(names) + 1}"
            out.append(names.get(r))
        return out


def without_ghosts(words):
    """Drops a word or two standing alone in silence when it is one of the lines whisper invents over music."""
    out, run = [], []

    def close():
        text = " ".join(w[0].strip() for w in run).lower().strip(" .!?,…")
        if not (len(run) <= 3 and text in GHOSTS):
            out.extend(run)

    for w in words:
        if run and w[1] - run[-1][2] >= GHOST_GAP_SEC:
            close()
            run = []
        run.append(w)
    if run:
        close()
    return out


def pieces(audio):
    """Cuts the recording into pieces of about PIECE_SEC, each cut at the quietest moment near the mark (so not mid-word)."""
    n = len(audio)
    step, around, win = int(PIECE_SEC * SAMPLE_RATE), int(10 * SAMPLE_RATE), int(0.3 * SAMPLE_RATE)
    out, start = [], 0
    while n - start > step + around:
        lo = start + step - around
        frames = audio[lo:lo + 2 * around]
        k = len(frames) // win
        energy = np.square(frames[:k * win]).reshape(k, win).mean(axis=1)
        cut = lo + int(np.argmin(energy)) * win + win // 2
        out.append((start, cut))
        start = cut
    out.append((start, n))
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
        report("progress", phase="prepare")

        voices = None
        if want_speakers:
            try:
                voices = Voices(audio)
            except Exception as e:  # noqa: BLE001  (the transcript is worth having without speakers)
                log("speaker detection is not available, going on without it:", repr(e))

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
        work += time.time() - t0
        report("progress", phase="text")

        def take():
            """The finished sentences; each one's voice is measured on the way (the speakers are decided at the end)."""
            nonlocal voices
            out = sentences.take()
            if voices is not None:
                try:
                    for s in out:
                        voices.add(s["s"], s["e"])
                except Exception as e:  # noqa: BLE001
                    log("speaker detection failed, going on without it:", repr(e))
                    voices = None
            return out

        sentences = Sentences()
        last = time.time()
        tick = time.time()
        language = options["language"]
        # The recording goes to whisper a few minutes at a time. Whisper prepares its input for everything it is given
        # at once, and an hour of continuous speech needs gigabytes for that; a piece needs next to nothing.
        def listen(start, end):
            """The words spoken in audio[start:end] (seconds), in the recording's own time, and how much of it was speech."""
            nonlocal work, tick, last, language
            words = []
            speech = 0.0
            at = start  # how far this stretch has been heard
            # faster-whisper cannot time the words of a crumb of sound (a breath the voice detection left over) and dies
            # on it with an IndexError, which used to take the whole episode along. What was heard up to there is kept
            # and the rest is listened to again from just behind it: a few seconds are lost at worst, not the episode.
            for attempt in range(LISTEN_RETRIES + 1):
                if end - at < 1:
                    break
                begin = at
                try:
                    segments, info = model.transcribe(audio[int(begin * SAMPLE_RATE):int(end * SAMPLE_RATE)], **options)
                    language = info.language or language
                    speech += getattr(info, "duration_after_vad", info.duration)
                    for seg in segments:  # a generator: the work happens here, one segment at a time
                        now = time.time()
                        work += now - tick
                        tick = now
                        if seg.words:
                            words.extend((w.word, w.start + begin, w.end + begin, w.probability) for w in seg.words)
                        elif seg.text.strip():
                            words.append((seg.text, seg.start + begin, seg.end + begin, 0))
                        at = max(at, seg.end + begin)
                        state["progress"] = max(state["progress"], at)
                        if now - last >= REPORT_EVERY:
                            ans = report("progress", phase="text")
                            while ans.get("pause"):  # paused in the UI: hold here, keep the job, keep saying we are alive
                                time.sleep(REPORT_EVERY)
                                ans = report("progress", phase="paused")
                            last = time.time()
                            tick = time.time()
                    break
                except (IndexError, ValueError) as e:
                    log(f"whisper gave up at {at / 60:.1f} min ({e!r}); going on behind it (attempt {attempt + 1})")
                    at += LISTEN_SKIP_SEC
            work += time.time() - tick  # a stretch without speech still took time (voice detection)
            tick = time.time()
            return words, speech

        for a, b in pieces(audio):
            p0, p1 = a / SAMPLE_RATE, b / SAMPLE_RATE
            words, speech = listen(p0, p1)
            state["speech"] += speech
            # Whisper works in 30-second windows and now and then gives up on the rest of one: after a jingle it
            # skipped 25 seconds of a host talking over music, although the same seconds on their own came out
            # complete. So every silence in the text that is long enough is listened to once more, by itself.
            tried = set()
            breaks = []
            for _ in range(GAP_PASSES):
                words.sort(key=lambda w: w[1])
                marks = [p0] + [t for w in words for t in (w[1], w[2])] + [p1]
                gaps = [(marks[i], marks[i + 1]) for i in range(0, len(marks), 2) if marks[i + 1] - marks[i] >= GAP_FILL_SEC]
                gaps = [g for g in gaps if (round(g[0]), round(g[1])) not in tried]
                if not gaps:
                    break
                found = 0
                for g0, g1 in gaps:
                    tried.add((round(g0), round(g1)))
                    more, _ = listen(g0 + 0.1, g1 - 0.1)
                    more = [w for w in more if w[1] >= g0 and w[2] <= g1 + 0.5]
                    if len(more) < GAP_MIN_WORDS:  # a word or two out of a long silence is whisper making things up
                        more = []
                    found += len(more)
                    if more:
                        breaks.extend((g0, g1))  # a stretch listened to separately starts and ends a sentence
                    words.extend(more)
                if found:
                    log(f"filled {found} words into {len(gaps)} gap(s) of {p0 / 60:.0f}-{p1 / 60:.0f} min")
                else:
                    break
            words.sort(key=lambda w: w[1])
            breaks.sort()
            before = p0
            for w in without_ghosts(words):
                if any(before <= t <= w[1] + 0.05 for t in breaks):
                    sentences.flush()
                sentences.add(*w)
                before = w[2]
            state["progress"] = p1
            t1 = time.time()
            batch = take()
            work += time.time() - t1
            tick = time.time()
            report("progress", batch, phase="text")
            last = time.time()
        sentences.flush()
        t1 = time.time()
        batch = take()
        speakers = None
        if voices is not None:
            try:
                speakers = voices.labels()  # one per sentence, in order
                log(f"speakers: {len({x for x in speakers if x})} voices in {len(speakers)} sentences")
            except Exception as e:  # noqa: BLE001
                log("speaker detection failed, the transcript stays without speakers:", repr(e))
        work += time.time() - t1
        state["progress"] = state["duration"]
        report("done", batch, language=language, **({"speakers": speakers} if speakers else {}))
        speed = state["duration"] / work if work else 0
        log(f"job {job_id} done: {state['duration'] / 60:.0f} min of audio in {work / 60:.0f} min ({speed:.2f}x), speech {state['speech'] / 60:.0f} min")


def relabel(job):
    """Decides again who says which sentence of a finished transcript. No whisper: one pass over the speech."""
    job_id = job["jobId"]
    count = int(job.get("speakers") or 0) or None
    segments = job.get("segments") or []  # [[idx, startMs, endMs], …] in order, the station's jingles left out
    log(f"relabel {job_id}: {job['title']} ({len(segments)} sentences, {count or 'unknown number of'} speakers)")
    base = {"relabel": True, "jobId": job_id, "worker": NAME, "revision": job.get("revision")}
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "audio")
        download(job["audio"], path)
        audio = decode_audio(path, sampling_rate=SAMPLE_RATE)
        voices = Voices(audio)
        last = time.time()
        for n, (_idx, s, e) in enumerate(segments):
            voices.add(s, e)
            if time.time() - last >= REPORT_EVERY:
                ans = call_retry("/api/transcribe/worker/report", {**base, "state": "progress", "phasePct": int(100 * n / len(segments))}) or {}
                if ans.get("cancel"):
                    raise Cancelled()
                last = time.time()
        found = voices.labels(count)
    call_retry("/api/transcribe/worker/report", {**base, "state": "done", "labels": [[seg[0], sp] for seg, sp in zip(segments, found)]})
    log(f"relabel {job_id} done: {len({x for x in found if x})} voices in {len(found)} sentences")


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
            job = call("/api/transcribe/worker/claim", {"worker": NAME, "device": DEVICE, "threads": THREADS, "caps": ["relabel"]})
        except Exception as e:  # noqa: BLE001
            log("claim failed:", e)
            job = None
        if not job:
            time.sleep(IDLE_POLL)
            continue
        again = job.get("kind") == "relabel"
        try:
            relabel(job) if again else run(job)
        except Cancelled:
            log(f"job {job['jobId']} was taken away (removed from the queue or given to someone else)")
        except Exception as e:  # noqa: BLE001
            log(f"job {job['jobId']} failed:", repr(e))
            try:
                call("/api/transcribe/worker/report", {"jobId": job["jobId"], "worker": NAME, "state": "failed", "error": repr(e), **({"relabel": True, "revision": job.get("revision")} if again else {})})
            except Exception as e2:  # noqa: BLE001
                log("could not report the failure:", e2)
            time.sleep(IDLE_POLL)


if __name__ == "__main__":
    main()

# TLIS transcription worker: faster-whisper on CPU + speaker detection (see worker.py).
# Whisper models are downloaded on first use into /models; the small speaker model is part of the image.
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 HF_HOME=/models/hf MODEL_DIR=/models
# faster-whisper brings its own audio decoder (PyAV) and voice detection (Silero VAD on onnxruntime): no ffmpeg, no torch
# requests: faster-whisper imports it but does not list it as a dependency.
# av is pinned: faster-whisper 1.1.1 calls av.open(metadata_errors=…), which newer PyAV releases no longer accept.
# sherpa-onnx: voice embeddings for telling speakers apart (onnxruntime, no Hugging Face token needed)
RUN pip install faster-whisper==1.1.1 av==13.1.0 requests==2.32.3 sherpa-onnx==1.12.40
# speaker model: a VoxCeleb ResNet34 voice embedding (27 MB)
RUN python - <<'PY'
import os, urllib.request
os.makedirs("/opt/diar", exist_ok=True)
urllib.request.urlretrieve("https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx", "/opt/diar/embedding.onnx")
assert os.path.getsize("/opt/diar/embedding.onnx") > 1_000_000
PY
RUN useradd --create-home --uid 1000 worker && mkdir -p /models && chown worker:worker /models
WORKDIR /app
COPY worker.py .
# fails the build, not the deploy, if a dependency does not import or the speaker model does not load
RUN python -c "import numpy as np, worker; v = worker.Voices(np.random.default_rng(0).standard_normal(16000 * 6).astype(np.float32) * 0.1); v.add(0, 3000); v.add(3000, 6000); p = worker.pieces(np.zeros(16000 * 700, dtype=np.float32)); assert p[0][0] == 0 and p[-1][1] == 16000 * 700 and all(a[1] == b[0] for a, b in zip(p, p[1:])) and all(b - a <= 16000 * 320 for a, b in p), p; print('ok', v.labels(), p)"
USER worker
VOLUME /models
CMD ["python", "worker.py"]

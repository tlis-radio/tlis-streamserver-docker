# TLIS transcription worker: faster-whisper on CPU + speaker detection (see worker.py).
# Whisper models are downloaded on first use into /models; the two small speaker models are part of the image.
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 HF_HOME=/models/hf MODEL_DIR=/models
# faster-whisper brings its own audio decoder (PyAV) and voice detection (Silero VAD on onnxruntime): no ffmpeg, no torch
# requests: faster-whisper imports it but does not list it as a dependency.
# av is pinned: faster-whisper 1.1.1 calls av.open(metadata_errors=…), which newer PyAV releases no longer accept.
# sherpa-onnx: who speaks when (pyannote segmentation + speaker embeddings on onnxruntime, no Hugging Face token needed)
RUN pip install faster-whisper==1.1.1 av==13.1.0 requests==2.32.3 sherpa-onnx==1.12.40
# speaker models: pyannote segmentation 3.0 (7 MB) and a VoxCeleb ResNet34 speaker embedding (27 MB)
RUN python - <<'PY'
import io, os, tarfile, urllib.request
base = "https://github.com/k2-fsa/sherpa-onnx/releases/download"
os.makedirs("/opt/diar", exist_ok=True)
data = urllib.request.urlopen(f"{base}/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2").read()
with tarfile.open(fileobj=io.BytesIO(data), mode="r:bz2") as tar:
    member = next(m for m in tar.getmembers() if m.name.endswith("/model.onnx"))
    open("/opt/diar/segmentation.onnx", "wb").write(tar.extractfile(member).read())
urllib.request.urlretrieve(f"{base}/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx", "/opt/diar/embedding.onnx")
for f in ("segmentation.onnx", "embedding.onnx"):
    assert os.path.getsize(f"/opt/diar/{f}") > 1_000_000, f
PY
RUN useradd --create-home --uid 1000 worker && mkdir -p /models && chown worker:worker /models
WORKDIR /app
COPY worker.py .
# fails the build, not the deploy, if a dependency does not import
RUN python -c "import worker, sherpa_onnx; print('ok')"
USER worker
VOLUME /models
CMD ["python", "worker.py"]

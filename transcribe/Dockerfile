# TLIS transcription worker: faster-whisper on CPU (see worker.py). Models are downloaded on first use into /models.
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 HF_HOME=/models/hf MODEL_DIR=/models
# faster-whisper brings its own audio decoder (PyAV) and voice detection (Silero VAD on onnxruntime): no ffmpeg, no torch
# requests: faster-whisper imports it but does not list it as a dependency
RUN pip install faster-whisper==1.1.1 requests==2.32.3
RUN useradd --create-home --uid 1000 worker && mkdir -p /models && chown worker:worker /models
WORKDIR /app
COPY worker.py .
USER worker
VOLUME /models
CMD ["python", "worker.py"]

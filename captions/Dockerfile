# SpeakSetu captions worker (LiveKit Agents + faster-whisper + Sarvam).
FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 HF_HOME=/models
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY agent.py ./
COPY engines ./engines
# Download the speech models into the image now, so the first call doesn't
# wait on a ~0.6 GB download (and doesn't time out doing it). The
# multilingual one is only *loaded* when Sarvam isn't configured.
ARG WHISPER_MODEL_SIZE_EN=base.en
ARG WHISPER_MODEL_SIZE_MULTI=small
RUN python -c "from faster_whisper import WhisperModel as W; W('${WHISPER_MODEL_SIZE_EN}', device='cpu', compute_type='int8'); W('${WHISPER_MODEL_SIZE_MULTI}', device='cpu', compute_type='int8')"
RUN python agent.py download-files
CMD ["python", "agent.py", "start"]

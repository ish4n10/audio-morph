FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    FFMPEG_LOCATION=/usr/bin \
    TORCH_HOME=/app/.api-temp/torch \
    XDG_CACHE_HOME=/app/.api-temp/cache \
    AUDIO_MORPH_DEMO_SESSION_ID=default \
    AUDIO_MORPH_TEMP_LIMIT_BYTES=104857600

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg libsndfile1 && \
    ffmpeg -version && \
    ffprobe -version && \
    rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/requirements.txt
RUN pip install --upgrade pip && pip install -r /app/requirements.txt

COPY api /app/api
COPY src /app/src
COPY demo-session /app/demo-session

RUN mkdir -p /app/.api-temp/sessions /app/.api-temp/renders /app/.api-temp/uploads /app/.api-temp/torch /app/.api-temp/cache

EXPOSE 8000

CMD ["sh", "-c", "uvicorn api.server:app --host 0.0.0.0 --port ${PORT:-8000}"]

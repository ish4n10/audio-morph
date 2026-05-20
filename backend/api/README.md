# API

This folder contains the FastAPI application for backend audio processing.

Current routes:
- `GET /health`
- `POST /api/v1/audio/render-eq`

Structure:
- `server.py`: FastAPI app setup
- `routes/`: HTTP route modules

Keep HTTP concerns here and keep the DSP logic in `backend/src`.

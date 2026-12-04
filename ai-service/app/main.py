from contextlib import asynccontextmanager
from fastapi import FastAPI
from deepface import DeepFace
from app.routes import router


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Pre-load Facenet model so live attendance & gate scans are instant
    try:
        DeepFace.build_model("Facenet")
    except Exception as exc:
        print(f"Warning preloading Facenet model: {exc}")
    yield


app = FastAPI(title="Attende-X AI Biometric Service", lifespan=lifespan)
app.include_router(router)


@app.get("/")
def home():
    return {"message": "AI Service Running", "models": ["Facenet", "MTCNN", "MFCC-Voiceprint"]}

from typing import Optional
from fastapi import APIRouter, UploadFile, File
from app.face_service import enroll_face, verify_face
from app.voice_service import enroll_voice, verify_voice

router = APIRouter()


@router.post("/enroll-face")
async def enroll_face_endpoint(face_image: UploadFile = File(...)):
    return await enroll_face(face_image)


@router.post("/verify-face")
async def verify_face_endpoint(
    live_image: UploadFile = File(...),
    original_image: UploadFile = File(...),
    prev_image: Optional[UploadFile] = File(None),
):
    return await verify_face(live_image, original_image, prev_image)


@router.post("/enroll-voice")
async def enroll_voice_endpoint(voice_audio: UploadFile = File(...)):
    return await enroll_voice(voice_audio)


@router.post("/verify-voice")
async def verify_voice_endpoint(
    live_audio: UploadFile = File(...),
    original_audio: UploadFile = File(...),
):
    return await verify_voice(live_audio, original_audio)

import os
import shutil
import uuid
import cv2
import numpy as np
from deepface import DeepFace

UPLOAD_DIR = "temp"
os.makedirs(UPLOAD_DIR, exist_ok=True)

MODEL_NAME = "Facenet"
DETECTOR_BACKEND = "mtcnn"


def _save_temp_image(upload_file) -> str:
    temp_path = os.path.join(UPLOAD_DIR, f"{uuid.uuid4().hex}.jpg")
    upload_file.file.seek(0)
    with open(temp_path, "wb") as buf:
        shutil.copyfileobj(upload_file.file, buf)
    return temp_path


def _detect_valid_faces(img_path: str, min_conf: float = 0.92) -> list[dict]:
    faces = DeepFace.extract_faces(
        img_path=img_path,
        detector_backend=DETECTOR_BACKEND,
        enforce_detection=False,
        align=True,
    )
    valid = []
    for f in faces:
        conf = float(f.get("confidence", 0))
        area = f.get("facial_area", {})
        fw, fh = int(area.get("w", 0)), int(area.get("h", 0))
        # Ignore tiny background noise/texture false positives (< 50x50 px)
        if conf >= min_conf and fw >= 50 and fh >= 50:
            valid.append(f)
    return valid


def _distance_to_confidence(distance: float, threshold: float = 0.40) -> float:
    # Map cosine distance [0, 0.8] cleanly to [100%, 0%] with ~50%+ at threshold boundary
    scale = max(threshold * 2.0, 0.80)
    pct = (1.0 - (distance / scale)) * 100.0
    return round(max(0.0, min(99.9, pct)), 1)


async def enroll_face(face_image) -> dict:
    """Validate face clarity, single-person framing, lighting, and Facenet embedding."""
    temp_path = _save_temp_image(face_image)
    try:
        img = cv2.imread(temp_path)
        if img is None:
            return {"ok": False, "reason": "Invalid image file"}

        faces = _detect_valid_faces(temp_path)
        if len(faces) == 0:
            return {"ok": False, "reason": "No clear face detected. Please face the camera in good lighting."}
        if len(faces) > 1:
            return {"ok": False, "reason": "Multiple faces detected. Only one person should be visible."}

        area = faces[0].get("facial_area", {})
        fw, fh = int(area.get("w", 0)), int(area.get("h", 0))
        if fw < 55 or fh < 55:
            return {"ok": False, "reason": "Face too far from camera. Please move slightly closer."}

        x, y = max(0, int(area.get("x", 0))), max(0, int(area.get("y", 0)))
        crop = img[y : y + fh, x : x + fw]
        gray = cv2.cvtColor(crop if crop.size > 0 else img, cv2.COLOR_BGR2GRAY)
        brightness = float(np.mean(gray))
        sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())

        if brightness < 32:
            return {"ok": False, "reason": "Lighting is too dark. Please turn on front light."}
        if sharpness < 15:
            return {"ok": False, "reason": "Image is too blurry. Hold steady for 1 second."}

        # Ensure Facenet embedding extracts cleanly
        reps = DeepFace.represent(
            img_path=temp_path,
            model_name=MODEL_NAME,
            detector_backend=DETECTOR_BACKEND,
            enforce_detection=False,
        )
        if not reps:
            return {"ok": False, "reason": "Could not extract facial features."}

        return {
            "ok": True,
            "confidence": round(float(faces[0].get("confidence", 0.95)) * 100.0, 1),
            "brightness": round(brightness, 1),
            "sharpness": round(sharpness, 1),
        }
    except Exception as exc:
        return {"ok": False, "reason": f"Face scan failed: {exc}"}
    finally:
        if os.path.exists(temp_path):
            os.remove(temp_path)


async def verify_face(live_image, original_image, prev_image=None) -> dict:
    """Verify live webcam frame against enrolled photo with face count and optional liveness check."""
    live_path = _save_temp_image(live_image)
    orig_path = _save_temp_image(original_image)
    prev_path = _save_temp_image(prev_image) if prev_image is not None else None

    try:
        live_img = cv2.imread(live_path)
        orig_img = cv2.imread(orig_path)
        if live_img is None or orig_img is None:
            return {"status": "absent", "verified": False, "confidence": 0.0, "reason": "Error processing image"}

        # Optional anti-static-spoof liveness check across 2 frames ~1s apart
        if prev_path is not None:
            prev_img = cv2.imread(prev_path)
            if prev_img is not None:
                a = cv2.resize(live_img, (160, 120))
                b = cv2.resize(prev_img, (160, 120))
                diff = float(np.mean(np.abs(a.astype(np.float32) - b.astype(np.float32))))
                if diff < 0.12:
                    return {
                        "status": "absent",
                        "verified": False,
                        "confidence": 0.0,
                        "reason": "Static/frozen image detected (liveness check failed)",
                    }

        faces = _detect_valid_faces(live_path)
        if len(faces) == 0:
            return {"status": "absent", "verified": False, "confidence": 0.0, "reason": "No face detected"}
        if len(faces) > 1:
            return {"status": "absent", "verified": False, "confidence": 0.0, "reason": "Multiple faces detected"}

        result = DeepFace.verify(
            img1_path=live_path,
            img2_path=orig_path,
            model_name=MODEL_NAME,
            detector_backend=DETECTOR_BACKEND,
            distance_metric="cosine",
            enforce_detection=False,
        )

        dist = float(result.get("distance", 1.0))
        thresh = float(result.get("threshold", 0.40))
        conf = _distance_to_confidence(dist, thresh)

        if result.get("verified"):
            return {
                "status": "present",
                "verified": True,
                "confidence": conf,
                "distance": round(dist, 4),
            }
        return {
            "status": "absent",
            "verified": False,
            "confidence": conf,
            "distance": round(dist, 4),
            "reason": "Face mismatch",
        }
    except Exception:
        return {"status": "absent", "verified": False, "confidence": 0.0, "reason": "Error processing image"}
    finally:
        for p in (live_path, orig_path, prev_path):
            if p and os.path.exists(p):
                os.remove(p)

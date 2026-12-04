import os
import shutil
import uuid
import wave
import numpy as np

UPLOAD_DIR = "temp"
os.makedirs(UPLOAD_DIR, exist_ok=True)

TARGET_SR = 16000
VOICE_MATCH_THRESHOLD = 0.72


def _hz_to_mel(hz: np.ndarray | float) -> np.ndarray | float:
    return 2595.0 * np.log10(1.0 + np.asarray(hz) / 700.0)


def _mel_to_hz(mel: np.ndarray | float) -> np.ndarray | float:
    return 700.0 * (10.0 ** (np.asarray(mel) / 2595.0) - 1.0)


def _mel_filterbank(sr: int = TARGET_SR, n_fft: int = 512, n_mels: int = 26, fmin: float = 80.0, fmax: float = 7600.0) -> np.ndarray:
    mels = np.linspace(_hz_to_mel(fmin), _hz_to_mel(fmax), n_mels + 2)
    hz = _mel_to_hz(mels)
    bins = np.floor((n_fft + 1) * hz / sr).astype(int)
    fb = np.zeros((n_mels, n_fft // 2 + 1), dtype=np.float32)
    for m in range(1, n_mels + 1):
        f_m_minus, f_m, f_m_plus = bins[m - 1], bins[m], bins[m + 1]
        if f_m > f_m_minus:
            for k in range(f_m_minus, f_m):
                fb[m - 1, k] = (k - f_m_minus) / (f_m - f_m_minus)
        if f_m_plus > f_m:
            for k in range(f_m, f_m_plus):
                fb[m - 1, k] = (f_m_plus - k) / (f_m_plus - f_m)
    return fb


_MEL_FB = _mel_filterbank()
_DCT_MAT = np.cos(np.pi * (np.arange(26)[:, None] + 0.5) * np.arange(15)[None, :] / 26.0).astype(np.float32)


def _read_wav_mono_16k(wav_path: str) -> tuple[np.ndarray, int]:
    """Read a PCM WAV file and convert it to mono float32 at 16 kHz."""
    with wave.open(wav_path, "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        sr = wf.getframerate()
        n_frames = wf.getnframes()
        raw = wf.readframes(n_frames)

    if sampwidth == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sampwidth == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth}")

    if channels > 1:
        data = data.reshape(-1, channels).mean(axis=1)

    if sr != TARGET_SR and len(data) > 0:
        x_old = np.linspace(0.0, 1.0, len(data))
        x_new = np.linspace(0.0, 1.0, max(1, int(len(data) * TARGET_SR / sr)))
        data = np.interp(x_new, x_old, data).astype(np.float32)
        sr = TARGET_SR

    return data, sr


def extract_voice_profile(wav_path: str) -> tuple[dict | None, str | None]:
    """Extract speaker voiceprint (13 vocal-tract MFCCs + Mel envelope + pitch F0)."""
    try:
        sig, sr = _read_wav_mono_16k(wav_path)
    except Exception as exc:
        return None, f"Invalid audio format: {exc}"

    if len(sig) < int(TARGET_SR * 0.8):
        return None, "Recording too short. Please speak for at least 2 seconds."

    # Trim initial 200ms button-click transient when user clicks Record
    if len(sig) > int(TARGET_SR * 1.2):
        sig = sig[int(0.20 * sr):]

    sig = sig - np.mean(sig)
    peak = float(np.max(np.abs(sig)))
    if peak < 0.008:
        return None, "No voice detected. Please speak clearly closer to the microphone."

    # Normalize amplitude before VAD & MFCC so mic distance/gain differences don't skew score
    sig = (sig / peak) * 0.7

    emph = np.append(sig[0], sig[1:] - 0.97 * sig[:-1]).astype(np.float32)
    frame_len, hop = 400, 160
    frames = np.lib.stride_tricks.sliding_window_view(emph, frame_len)[::hop]
    rms = np.sqrt(np.mean(frames ** 2, axis=1))
    thresh = max(0.012, 0.18 * float(np.percentile(rms, 90)))
    mask = rms >= thresh
    active = frames[mask]

    if len(active) < 15:
        return None, "Not enough clear speech detected. Please speak the full phrase clearly."

    win = np.hamming(frame_len).astype(np.float32)
    mag = np.abs(np.fft.rfft(active * win, n=512)) ** 2
    mel_e = np.log(np.maximum(mag @ _MEL_FB.T, 1e-10))
    mfcc = (mel_e @ _DCT_MAT)[:, 1:14]  # 13 vocal-tract coefficients

    raw_frames = np.lib.stride_tricks.sliding_window_view(sig, frame_len)[::hop][mask]
    f0s = []
    for fr in raw_frames:
        fr0 = fr - np.mean(fr)
        norm = float(np.sum(fr0 ** 2))
        if norm < 1e-6:
            continue
        ac = np.correlate(fr0, fr0, mode="full")[frame_len - 1:] / norm
        seg = ac[53:200]
        idx = int(np.argmax(seg))
        if seg[idx] > 0.45:
            f0s.append(sr / (53 + idx))

    f0_med = float(np.median(f0s)) if f0s else 0.0
    return {
        "mfcc_mean": mfcc.mean(axis=0),
        "mel_mean": mel_e.mean(axis=0),
        "f0": f0_med,
        "speech_seconds": round(len(active) * hop / sr, 2),
        "duration": round(len(sig) / sr, 2),
    }, None


def compare_voice_profiles(p1: dict, p2: dict) -> float:
    """Compute similarity score in [0, 1] across MFCC timbre, Mel spectral envelope, and Pitch F0."""
    m1 = p1["mfcc_mean"] - np.mean(p1["mfcc_mean"])
    m2 = p2["mfcc_mean"] - np.mean(p2["mfcc_mean"])
    cos_m = max(0.0, float(np.dot(m1, m2) / (np.linalg.norm(m1) * np.linalg.norm(m2) + 1e-8)))

    e1 = p1["mel_mean"] - np.mean(p1["mel_mean"])
    e2 = p2["mel_mean"] - np.mean(p2["mel_mean"])
    cos_e = max(0.0, float(np.dot(e1, e2) / (np.linalg.norm(e1) * np.linalg.norm(e2) + 1e-8)))

    l2_u = float(np.linalg.norm(m1 / (np.linalg.norm(m1) + 1e-8) - m2 / (np.linalg.norm(m2) + 1e-8)))
    l2_sim = float(np.exp(-l2_u / 0.85))

    if p1["f0"] > 0 and p2["f0"] > 0:
        f0_sim = float(np.exp(-abs(p1["f0"] - p2["f0"]) / 35.0))
    else:
        f0_sim = 0.65

    score = 0.40 * cos_m + 0.15 * cos_e + 0.30 * f0_sim + 0.15 * l2_sim
    print(
        f"[VOICE] cos_m={cos_m:.3f} cos_e={cos_e:.3f} f0_sim={f0_sim:.3f} "
        f"(live={p1['f0']:.1f}Hz orig={p2['f0']:.1f}Hz) score={score:.3f}"
    )
    return score


def _save_temp_upload(upload_file, suffix: str = ".wav") -> str:
    temp_path = os.path.join(UPLOAD_DIR, f"{uuid.uuid4().hex}{suffix}")
    upload_file.file.seek(0)
    with open(temp_path, "wb") as buf:
        shutil.copyfileobj(upload_file.file, buf)
    return temp_path


async def enroll_voice(voice_audio) -> dict:
    """Validate and extract an enrollment voiceprint from an uploaded WAV sample."""
    temp_path = _save_temp_upload(voice_audio)
    try:
        profile, err = extract_voice_profile(temp_path)
        if err:
            return {"ok": False, "reason": err}
        return {
            "ok": True,
            "duration": profile["duration"],
            "speech_seconds": profile["speech_seconds"],
            "f0": round(profile["f0"], 1),
        }
    finally:
        if os.path.exists(temp_path):
            os.remove(temp_path)


async def verify_voice(live_audio, original_audio) -> dict:
    """Compare live speech audio against the user's enrolled reference voice recording."""
    live_path = _save_temp_upload(live_audio)
    orig_path = _save_temp_upload(original_audio)
    try:
        live_prof, live_err = extract_voice_profile(live_path)
        if live_err:
            return {"verified": False, "status": "mismatch", "confidence": 0.0, "reason": live_err}

        orig_prof, orig_err = extract_voice_profile(orig_path)
        if orig_err:
            return {"verified": False, "status": "mismatch", "confidence": 0.0, "reason": f"Enrolled voice error: {orig_err}"}

        score = compare_voice_profiles(live_prof, orig_prof)
        confidence_pct = round(min(99.9, max(0.0, score * 100.0)), 1)
        verified = score >= VOICE_MATCH_THRESHOLD
        if verified:
            return {
                "verified": True,
                "status": "verified",
                "confidence": confidence_pct,
                "f0_live": round(live_prof["f0"], 1),
                "f0_enrolled": round(orig_prof["f0"], 1),
            }
        return {
            "verified": False,
            "status": "mismatch",
            "confidence": confidence_pct,
            "reason": "Voice mismatch (speaker voiceprint did not match)",
            "f0_live": round(live_prof["f0"], 1),
            "f0_enrolled": round(orig_prof["f0"], 1),
        }
    finally:
        for p in (live_path, orig_path):
            if os.path.exists(p):
                os.remove(p)

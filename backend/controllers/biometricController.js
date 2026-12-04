const fs = require("fs");
const path = require("path");
const axios = require("axios");
const FormData = require("form-data");
const jwt = require("jsonwebtoken");
const User = require("../models/User");

const AI_BASE_URL = process.env.AI_SERVICE_URL || "http://127.0.0.1:8000";
const VIDEO_SERVER_URL = process.env.VIDEO_SERVER_URL || "http://127.0.0.1:7000";

const FACES_DIR = path.join(__dirname, "..", "biometrics", "faces");
const VOICES_DIR = path.join(__dirname, "..", "biometrics", "voices");
const ORIGINAL_DIR = path.join(__dirname, "..", "original");

[FACES_DIR, VOICES_DIR, ORIGINAL_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

const sanitizeKey = (value) =>
  String(value || "user")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "_");

const decodeBase64Image = (input) => {
  if (!input || typeof input !== "string") return null;
  const parts = input.split(",");
  const raw = parts.length > 1 ? parts[1] : parts[0];
  if (!raw) return null;
  return Buffer.from(raw, "base64");
};

const serializeUser = (user) => ({
  id: user._id,
  fullName: user.fullName || user.email.split("@")[0],
  email: user.email,
  role: user.role || "student",
  isVerified: Boolean(user.isVerified),
  faceEnrolled: Boolean(user.faceEnrolled),
  voiceEnrolled: Boolean(user.voiceEnrolled),
});

// ENROLL FACE PHOTO
exports.enrollFace = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ ok: false, message: "User not found" });

    const imgBuffer = decodeBase64Image(req.body.image);
    if (!imgBuffer || imgBuffer.length < 500) {
      return res.status(400).json({ ok: false, message: "Valid face image is required" });
    }

    const formData = new FormData();
    formData.append("face_image", imgBuffer, {
      filename: "enroll_face.jpg",
      contentType: "image/jpeg",
    });

    const aiRes = await axios.post(`${AI_BASE_URL}/enroll-face`, formData, {
      headers: formData.getHeaders(),
      timeout: 30000,
    });

    if (!aiRes.data?.ok) {
      return res.status(400).json({
        ok: false,
        message: aiRes.data?.reason || "Face scan failed quality check",
      });
    }

    const key = sanitizeKey(user.email);
    const facePath = path.join(FACES_DIR, `${key}.jpg`);
    const origCopyPath = path.join(ORIGINAL_DIR, `${key}.jpg`);

    fs.writeFileSync(facePath, imgBuffer);
    fs.writeFileSync(origCopyPath, imgBuffer);

    user.faceEnrolled = true;
    user.faceImagePath = facePath;
    user.enrolledAt = new Date();
    await user.save();

    res.json({
      ok: true,
      message: "Face biometric enrolled successfully",
      quality: aiRes.data,
      user: serializeUser(user),
    });
  } catch (err) {
    console.error("enrollFace error:", err.message);
    res.status(500).json({ ok: false, message: "Failed to scan face with AI service" });
  }
};

// ENROLL VOICE SAMPLE
exports.enrollVoice = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ ok: false, message: "User not found" });

    if (!req.file || !req.file.buffer || req.file.buffer.length < 1000) {
      return res.status(400).json({ ok: false, message: "Valid WAV audio recording is required" });
    }

    const formData = new FormData();
    formData.append("voice_audio", req.file.buffer, {
      filename: "enroll_voice.wav",
      contentType: "audio/wav",
    });

    const aiRes = await axios.post(`${AI_BASE_URL}/enroll-voice`, formData, {
      headers: formData.getHeaders(),
      timeout: 20000,
    });

    if (!aiRes.data?.ok) {
      return res.status(400).json({
        ok: false,
        message: aiRes.data?.reason || "Voice recording did not pass clarity check",
      });
    }

    const key = sanitizeKey(user.email);
    const voicePath = path.join(VOICES_DIR, `${key}.wav`);
    fs.writeFileSync(voicePath, req.file.buffer);

    user.voiceEnrolled = true;
    user.voiceAudioPath = voicePath;
    user.enrolledAt = new Date();
    await user.save();

    res.json({
      ok: true,
      message: "Voiceprint enrolled successfully",
      voice: aiRes.data,
      user: serializeUser(user),
    });
  } catch (err) {
    console.error("enrollVoice error:", err.message);
    res.status(500).json({ ok: false, message: "Failed to analyze voice with AI service" });
  }
};

// PREVIEW ENROLLED FACE PHOTO
exports.facePreview = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user || !user.faceImagePath || !fs.existsSync(user.faceImagePath)) {
      return res.status(404).json({ message: "Face photo not enrolled" });
    }
    res.sendFile(path.resolve(user.faceImagePath));
  } catch (err) {
    res.status(500).json({ message: "Error loading face preview" });
  }
};

// PRE-JOIN DUAL BIOMETRIC GATE (FACE + LIVENESS + VOICE)
exports.verifyEntry = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ verified: false, message: "User not found" });

    if (!user.faceEnrolled || !user.faceImagePath || !fs.existsSync(user.faceImagePath)) {
      return res.status(400).json({
        verified: false,
        needsEnrollment: true,
        message: "Please scan and enroll your face first.",
      });
    }
    if (!user.voiceEnrolled || !user.voiceAudioPath || !fs.existsSync(user.voiceAudioPath)) {
      return res.status(400).json({
        verified: false,
        needsEnrollment: true,
        message: "Please record and enroll your voice sample first.",
      });
    }

    const roomCode = String(req.body.roomCode || "").trim().toUpperCase();
    const liveBuf = decodeBase64Image(req.body.liveImage);
    const prevBuf = decodeBase64Image(req.body.prevImage);

    if (!roomCode) {
      return res.status(400).json({ verified: false, message: "Room code is required" });
    }
    if (!liveBuf || liveBuf.length < 500) {
      return res.status(400).json({ verified: false, message: "Live face photo is required" });
    }
    if (!req.file || !req.file.buffer || req.file.buffer.length < 1000) {
      return res.status(400).json({ verified: false, message: "Live voice recording is required" });
    }

    const faceForm = new FormData();
    faceForm.append("live_image", liveBuf, { filename: "live.jpg", contentType: "image/jpeg" });
    faceForm.append("original_image", fs.createReadStream(user.faceImagePath));
    if (prevBuf && prevBuf.length > 500) {
      faceForm.append("prev_image", prevBuf, { filename: "prev.jpg", contentType: "image/jpeg" });
    }

    const voiceForm = new FormData();
    voiceForm.append("live_audio", req.file.buffer, { filename: "live.wav", contentType: "audio/wav" });
    voiceForm.append("original_audio", fs.createReadStream(user.voiceAudioPath));

    const [faceRes, voiceRes] = await Promise.all([
      axios.post(`${AI_BASE_URL}/verify-face`, faceForm, { headers: faceForm.getHeaders(), timeout: 30000 }),
      axios.post(`${AI_BASE_URL}/verify-voice`, voiceForm, { headers: voiceForm.getHeaders(), timeout: 20000 }),
    ]);

    const faceData = faceRes.data || {};
    const voiceData = voiceRes.data || {};
    const faceOk = Boolean(faceData.verified);
    const voiceOk = Boolean(voiceData.verified);
    const passed = faceOk && voiceOk;

    let reason = "Verified";
    if (!passed) {
      if (!faceOk && !voiceOk) {
        reason = `Wrong person detected: ${faceData.reason || "Face mismatch"} & ${voiceData.reason || "Voice mismatch"}`;
      } else if (!faceOk) {
        reason = `Access Denied: ${faceData.reason || "Face did not match registered student"}`;
      } else {
        reason = `Access Denied: ${voiceData.reason || "Voiceprint did not match registered student"}`;
      }
    }

    // Log entry verification attempt + notify teacher live via Video Server Socket.IO
    try {
      await axios.post(
        `${VIDEO_SERVER_URL}/api/internal/log-entry`,
        {
          roomCode,
          username: user.email,
          fullName: user.fullName || user.email.split("@")[0],
          checkType: "entry",
          faceStatus: faceOk ? "present" : "mismatch",
          faceConfidence: Number(faceData.confidence || 0),
          voiceStatus: voiceOk ? "verified" : "mismatch",
          voiceConfidence: Number(voiceData.confidence || 0),
          finalStatus: passed ? "present" : "blocked",
          reason,
        },
        { timeout: 5000 }
      );
    } catch (logErr) {
      console.warn("Could not log entry to video server:", logErr.message);
    }

    if (!passed) {
      return res.status(403).json({
        verified: false,
        face: faceData,
        voice: voiceData,
        message: reason,
      });
    }

    const entryToken = jwt.sign(
      { id: user._id, email: user.email, roomCode, verifiedEntry: true },
      process.env.JWT_SECRET,
      { expiresIn: "4h" }
    );

    res.json({
      verified: true,
      entryToken,
      face: faceData,
      voice: voiceData,
      message: "Face & Voice Verified! Entering Classroom...",
    });
  } catch (err) {
    console.error("verifyEntry error:", err.message);
    res.status(500).json({
      verified: false,
      message: "Biometric verification service error. Ensure AI service is running.",
    });
  }
};

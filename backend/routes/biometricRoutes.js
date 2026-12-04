const express = require("express");
const multer = require("multer");
const router = express.Router();
const authMiddleware = require("../middleware/authMiddleware");
const biometricController = require("../controllers/biometricController");

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

router.post("/enroll-face", authMiddleware, biometricController.enrollFace);
router.post("/enroll-voice", authMiddleware, upload.single("audio"), biometricController.enrollVoice);
router.get("/face-preview", authMiddleware, biometricController.facePreview);
router.post("/verify-entry", authMiddleware, upload.single("audio"), biometricController.verifyEntry);

module.exports = router;

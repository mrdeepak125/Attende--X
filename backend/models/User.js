const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  fullName: { type: String, default: "" },
  email: { type: String, unique: true, required: true },
  password: { type: String, required: true },
  role: { type: String, enum: ["student", "teacher"], default: "student" },
  isVerified: { type: Boolean, default: false },
  faceEnrolled: { type: Boolean, default: false },
  voiceEnrolled: { type: Boolean, default: false },
  faceImagePath: { type: String, default: "" },
  voiceAudioPath: { type: String, default: "" },
  enrolledAt: { type: Date },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("User", userSchema);

"use strict";
const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  email:         { type: String, unique: true, required: true, lowercase: true, trim: true },
  password:      { type: String, required: true },
  username:      { type: String, trim: true },
  userType:      { type: String, enum: ["student", "teacher", null], default: null },
  fullName:      { type: String, default: "" },
  role:          { type: String, enum: ["student", "teacher", null], default: null },
  faceEnrolled:  { type: Boolean, default: false },
  voiceEnrolled: { type: Boolean, default: false },
  faceImagePath: { type: String, default: "" },
  voiceAudioPath:{ type: String, default: "" },
  enrolledAt:    { type: Date },
  isVerified:    { type: Boolean, default: false },
  originalImage: { type: String, default: null }, // base64 for face attendance
  createdAt:     { type: Date, default: Date.now }
});

module.exports = mongoose.model("User", userSchema);
const User = require("../models/User");
const Otp = require("../models/Otp");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const transporter = require("../config/mail");
const generateOtp = require("../utils/generateOtp");

const serializeUser = (user) => ({
  id: user._id,
  fullName: user.fullName || user.email.split("@")[0],
  email: user.email,
  role: user.role || "student",
  isVerified: Boolean(user.isVerified),
  faceEnrolled: Boolean(user.faceEnrolled),
  voiceEnrolled: Boolean(user.voiceEnrolled),
});

// SEND OTP (logs fallback OTP on console if SMTP fails/times out)
const sendOtpEmail = async (email, otp) => {
  console.log(`[OTP] ${email} -> ${otp}`);
  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: email,
      subject: "Attende-X Verification OTP",
      html: `<h3>Your Attende-X OTP is: <b>${otp}</b></h3><p>Valid for 5 minutes.</p>`,
    });
    return true;
  } catch (err) {
    console.warn("Email send warning (OTP still saved in DB):", err.message);
    return false;
  }
};

// SIGNUP
exports.signup = async (req, res) => {
  try {
    const { fullName, email, password, role } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: "Email and password are required" });
    }

    const normalizedRole = role === "teacher" ? "teacher" : "student";
    const hashed = await bcrypt.hash(password, 10);
    const existing = await User.findOne({ email });

    if (existing && existing.isVerified) {
      return res.status(400).json({ message: "User already exists. Please login." });
    }

    if (existing && !existing.isVerified) {
      existing.fullName = fullName || existing.fullName || email.split("@")[0];
      existing.password = hashed;
      existing.role = normalizedRole;
      await existing.save();
    } else {
      await User.create({
        fullName: fullName || email.split("@")[0],
        email,
        password: hashed,
        role: normalizedRole,
      });
    }

    await Otp.deleteMany({ email });
    const otp = generateOtp();
    await Otp.create({
      email,
      otp,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    const mailSent = await sendOtpEmail(email, otp);
    res.json({
      message: mailSent
        ? "OTP sent to email"
        : "OTP generated (check backend console if email is blocked)",
    });
  } catch (err) {
    console.error("Signup Error:", err);
    res.status(500).json({ message: "Server error during signup" });
  }
};

// VERIFY OTP
exports.verifyOtp = async (req, res) => {
  try {
    const { email, otp, action } = req.body;
    const record = await Otp.findOne({ email, otp });

    if (!record) return res.status(400).json({ message: "Invalid OTP" });
    if (record.expiresAt < Date.now()) {
      return res.status(400).json({ message: "OTP expired" });
    }

    if (action === "signup") {
      await User.updateOne({ email }, { isVerified: true });
      await Otp.deleteMany({ email });

      const user = await User.findOne({ email });
      const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, {
        expiresIn: "1d",
      });

      return res.json({
        message: "Email verified successfully",
        token,
        user: serializeUser(user),
      });
    }

    return res.json({ message: "OTP valid" });
  } catch (err) {
    console.log("verifyOtp error", err);
    res.status(500).json({ message: "Server error" });
  }
};

// LOGIN
exports.login = async (req, res) => {
  try {
    const { email, password, role } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: "Email and password required" });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    if (!user.password) {
      return res.status(500).json({ message: "User password missing in DB" });
    }
    if (!user.isVerified) {
      return res.status(403).json({ message: "Please verify email first" });
    }

    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      return res.status(401).json({ message: "Invalid password" });
    }

    if (role === "student" || role === "teacher") {
      if (user.role !== role) {
        user.role = role;
        await user.save();
      }
    }

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, {
      expiresIn: "1d",
    });

    res.json({
      message: "Login successful",
      token,
      user: serializeUser(user),
    });
  } catch (error) {
    console.log("Login Error:", error);
    res.status(500).json({ message: "Server error" });
  }
};

// GET CURRENT PROFILE
exports.me = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json({ user: serializeUser(user) });
  } catch (error) {
    console.error("Me Error:", error);
    res.status(500).json({ message: "Server error" });
  }
};

// FORGOT PASSWORD
exports.forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    const user = await User.findOne({ email });
    if (!user) return res.status(404).json({ message: "User not found" });

    await Otp.deleteMany({ email });
    const otp = generateOtp();
    await Otp.create({
      email,
      otp,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    await sendOtpEmail(email, otp);
    res.json({ message: "Reset OTP sent" });
  } catch (error) {
    console.error("ForgotPassword Error:", error);
    res.status(500).json({ message: "Server error" });
  }
};

// RESET PASSWORD
exports.resetPassword = async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;
    const record = await Otp.findOne({ email, otp });
    if (!record) return res.status(400).json({ message: "Invalid OTP" });
    if (record.expiresAt < Date.now()) {
      return res.status(400).json({ message: "OTP expired" });
    }

    const hashed = await bcrypt.hash(newPassword, 10);
    await User.updateOne({ email }, { password: hashed });
    await Otp.deleteMany({ email });

    res.json({ message: "Password reset successful" });
  } catch (error) {
    console.error("ResetPassword Error:", error);
    res.status(500).json({ message: "Server error" });
  }
};

require("dotenv").config();
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const mongoose = require("mongoose");
const axios = require("axios");
const FormData = require("form-data");
const fs = require("fs");
const path = require("path");
const cors = require("cors");
const { createObjectCsvWriter } = require("csv-writer");

const app = express();
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  next();
});
app.use(cors());
app.use(express.json({ limit: "50mb" }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: [
      /^http:\/\/localhost(:\d+)?$/,
      /^http:\/\/127\.0\.0\.1(:\d+)?$/,
      /\.vercel\.app$/,
      /\.onrender\.com$/,
    ],
    methods: ["GET", "POST"],
  },
});

mongoose
  .connect(process.env.MONGO_URI_VIDEO || "mongodb://127.0.0.1:27017/videoAttendance")
  .then(() => console.log("VideoAttendance MongoDB Connected"))
  .catch((err) => console.error("Video Mongo error:", err));

// ===== FOLDERS =====
const LIVE_DIR = path.join(__dirname, "live");
const ORIGINAL_DIR = path.join(__dirname, "original");
const BIOMETRIC_FACES_DIR = path.join(__dirname, "biometrics", "faces");
[LIVE_DIR, ORIGINAL_DIR, BIOMETRIC_FACES_DIR].forEach((d) => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

const sanitizeKey = (value) =>
  String(value || "user")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "_");

const resolveOriginalFacePath = (username) => {
  const raw = String(username || "").trim();
  const safe = sanitizeKey(raw);
  const candidates = [
    path.join(BIOMETRIC_FACES_DIR, `${safe}.jpg`),
    path.join(ORIGINAL_DIR, `${safe}.jpg`),
    path.join(ORIGINAL_DIR, `${raw}.jpg`),
    path.join(ORIGINAL_DIR, `${raw.toUpperCase()}.jpg`),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
};

// ===== CSV =====
const csvPath = path.join(__dirname, "attendance_log.csv");
const csvWriter = createObjectCsvWriter({
  path: csvPath,
  header: [
    { id: "username", title: "Username" },
    { id: "time", title: "Time" },
    { id: "result", title: "Result" },
  ],
  append: fs.existsSync(csvPath),
});

// ===== MODELS =====
const classSessionSchema = new mongoose.Schema({
  roomCode: { type: String, unique: true, required: true },
  className: { type: String, required: true },
  teacherEmail: { type: String, default: "" },
  teacherName: { type: String, default: "Teacher" },
  maxStudents: { type: Number, default: 50 },
  duration: { type: Number, default: 60 },
  isActive: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
});
const ClassSession = mongoose.model("ClassSession", classSessionSchema);

const attendanceSchema = new mongoose.Schema({
  roomCode: { type: String, default: "GENERAL" },
  username: String,
  fullName: { type: String, default: "" },
  checkType: { type: String, default: "periodic" }, // entry | periodic | manual
  faceStatus: { type: String, default: "unknown" },
  faceConfidence: { type: Number, default: 0 },
  voiceStatus: { type: String, default: "n/a" },
  voiceConfidence: { type: Number, default: 0 },
  finalStatus: { type: String, default: "absent" }, // present | absent | blocked
  reason: { type: String, default: "" },
  time: { type: Date, default: Date.now },
  result: String,
});
const Attendance = mongoose.model("Attendance", attendanceSchema);

// ===== ROOM STORE =====
let rooms = {};
let roomBreakState = {}; // { [roomCode]: { onBreak: boolean, startedAt: string | null } }
let studentWarnings = {}; // { [roomCode]: { [username]: number } }

const getBreakState = (roomCode) => roomBreakState[roomCode] || { onBreak: false, startedAt: null };
const resetWarnings = (roomCode, username) => {
  if (!studentWarnings[roomCode]) studentWarnings[roomCode] = {};
  studentWarnings[roomCode][username] = 0;
};

const broadcastAttendanceRecord = (record) => {
  const roomCode = record.roomCode || "GENERAL";
  io.to(roomCode).emit("attendance-update", record);
  io.emit("global-teacher-update", record);

  if (record.finalStatus !== "present") {
    const alertPayload = {
      id: String(record._id || Date.now()),
      roomCode,
      username: record.username,
      fullName: record.fullName || record.username,
      checkType: record.checkType,
      finalStatus: record.finalStatus,
      reason: record.reason || "Biometric mismatch",
      faceConfidence: record.faceConfidence,
      voiceConfidence: record.voiceConfidence,
      time: record.time,
    };
    io.to(roomCode).emit("security-alert", alertPayload);
    io.emit("global-security-alert", alertPayload);
  }
};

// ================= CLASSES API =================
app.post("/api/classes", async (req, res) => {
  try {
    const { roomCode, className, teacherEmail, teacherName, maxStudents, duration } = req.body;
    if (!roomCode || !className) {
      return res.status(400).json({ ok: false, message: "roomCode and className are required" });
    }
    const normalizedCode = String(roomCode).trim().toUpperCase();
    const classSession = await ClassSession.findOneAndUpdate(
      { roomCode: normalizedCode },
      {
        roomCode: normalizedCode,
        className,
        teacherEmail: teacherEmail || "",
        teacherName: teacherName || "Teacher",
        maxStudents: Number(maxStudents) || 50,
        duration: Number(duration) || 60,
        isActive: true,
        createdAt: new Date(),
      },
      { upsert: true, new: true }
    );
    res.json({ ok: true, classSession });
  } catch (err) {
    console.error("Create class error:", err);
    res.status(500).json({ ok: false, message: "Failed to create class" });
  }
});

app.get("/api/classes", async (req, res) => {
  try {
    const filter = req.query.teacherEmail ? { teacherEmail: req.query.teacherEmail } : {};
    const classes = await ClassSession.find(filter).sort({ createdAt: -1 }).limit(20).lean();
    const enriched = await Promise.all(
      classes.map(async (c) => {
        const logs = await Attendance.find({ roomCode: c.roomCode }).lean();
        const studentsPresent = new Set(logs.filter((l) => l.finalStatus === "present").map((l) => l.username)).size;
        const blockedCount = logs.filter((l) => l.finalStatus === "blocked").length;
        return { ...c, studentsPresent, blockedCount, totalChecks: logs.length };
      })
    );
    res.json({ ok: true, classes: enriched });
  } catch (err) {
    console.error("List classes error:", err);
    res.status(500).json({ ok: false, message: "Failed to fetch classes" });
  }
});

app.get("/api/classes/:roomCode", async (req, res) => {
  try {
    const code = String(req.params.roomCode || "").trim().toUpperCase();
    const classSession = await ClassSession.findOne({ roomCode: code }).lean();
    if (!classSession) {
      return res.status(404).json({ exists: false, message: "Class room not found. Check room code with teacher." });
    }
    res.json({ exists: true, classSession });
  } catch (err) {
    res.status(500).json({ exists: false, message: "Error checking class room" });
  }
});

// ================= ATTENDANCE LOGS & EXPORT =================
app.post("/api/internal/log-entry", async (req, res) => {
  try {
    const {
      roomCode,
      username,
      fullName,
      checkType,
      faceStatus,
      faceConfidence,
      voiceStatus,
      voiceConfidence,
      finalStatus,
      reason,
    } = req.body;

    const record = await Attendance.create({
      roomCode: String(roomCode || "GENERAL").toUpperCase(),
      username,
      fullName: fullName || username,
      checkType: checkType || "entry",
      faceStatus: faceStatus || "unknown",
      faceConfidence: Number(faceConfidence || 0),
      voiceStatus: voiceStatus || "n/a",
      voiceConfidence: Number(voiceConfidence || 0),
      finalStatus: finalStatus || "blocked",
      reason: reason || "",
      time: new Date(),
      result: JSON.stringify({
        roomCode,
        checkType,
        finalStatus,
        faceConfidence,
        voiceConfidence,
        reason,
      }),
    });

    if (finalStatus === "present") {
      resetWarnings(String(roomCode || "GENERAL").toUpperCase(), username);
    }

    await csvWriter.writeRecords([
      {
        username: `${username} (${roomCode})`,
        time: record.time,
        result: record.result,
      },
    ]);

    broadcastAttendanceRecord(record.toObject());
    res.json({ ok: true, record });
  } catch (err) {
    console.error("Internal log error:", err);
    res.status(500).json({ ok: false });
  }
});

const buildStudentSummary = (logs) => {
  const byUser = {};
  for (const log of logs) {
    const key = log.username || "unknown";
    if (!byUser[key]) {
      byUser[key] = {
        username: key,
        fullName: log.fullName || key,
        roomCode: log.roomCode || "GENERAL",
        latestStatus: log.finalStatus || "absent",
        faceConfidence: log.faceConfidence || 0,
        voiceConfidence: log.voiceConfidence || 0,
        presentChecks: 0,
        failedChecks: 0,
        blockedAttempts: 0,
        lastReason: log.reason || "",
        lastCheckTime: log.time,
      };
    }
    const item = byUser[key];
    if (log.finalStatus === "present") item.presentChecks += 1;
    else if (log.finalStatus === "blocked") item.blockedAttempts += 1;
    else item.failedChecks += 1;

    if (!item.lastCheckTime || new Date(log.time) >= new Date(item.lastCheckTime)) {
      item.latestStatus = log.finalStatus || "absent";
      if (log.faceConfidence) item.faceConfidence = log.faceConfidence;
      if (log.voiceConfidence) item.voiceConfidence = log.voiceConfidence;
      item.lastReason = log.reason || "";
      item.lastCheckTime = log.time;
    }
  }
  return Object.values(byUser);
};

app.get("/api/attendance/:roomCode", async (req, res) => {
  try {
    const code = String(req.params.roomCode || "").trim().toUpperCase();
    const logs = await Attendance.find({ roomCode: code }).sort({ time: -1 }).limit(200).lean();
    const summary = buildStudentSummary(logs);
    res.json({ ok: true, logs, summary });
  } catch (err) {
    res.status(500).json({ ok: false, message: "Failed to fetch attendance" });
  }
});

app.get("/api/attendance-all", async (req, res) => {
  try {
    const logs = await Attendance.find().sort({ time: -1 }).limit(150).lean();
    const classesCount = await ClassSession.countDocuments();
    const summary = buildStudentSummary(logs);
    res.json({ ok: true, logs, summary, classesCount });
  } catch (err) {
    res.status(500).json({ ok: false, message: "Failed to fetch all attendance" });
  }
});

app.get("/api/attendance/:roomCode/export", async (req, res) => {
  try {
    const code = String(req.params.roomCode || "").trim().toUpperCase();
    const query = code === "ALL" ? {} : { roomCode: code };
    const logs = await Attendance.find(query).sort({ time: -1 }).lean();

    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = "RoomCode,StudentName,Email,CheckType,FinalStatus,FaceStatus,FaceConfidence(%),VoiceStatus,VoiceConfidence(%),Reason,Timestamp\n";
    const rows = logs
      .map((l) =>
        [
          esc(l.roomCode || "GENERAL"),
          esc(l.fullName || l.username),
          esc(l.username),
          esc(l.checkType || "periodic"),
          esc(l.finalStatus || "absent"),
          esc(l.faceStatus || ""),
          esc(l.faceConfidence ?? 0),
          esc(l.voiceStatus || "n/a"),
          esc(l.voiceConfidence ?? 0),
          esc(l.reason || ""),
          esc(new Date(l.time).toISOString()),
        ].join(",")
      )
      .join("\n");

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="attendance_${code}.csv"`);
    res.send(header + rows);
  } catch (err) {
    res.status(500).json({ ok: false, message: "CSV export failed" });
  }
});

// ================= LEGACY LIVE VIEW =================
app.get("/", (req, res) => {
  res.send(`
<!DOCTYPE html>
<html>
<head>
<title>Attende-X Smart Live Verification</title>
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
body{margin:0;background:#0f172a;color:white;font-family:sans-serif}
.top{padding:12px;text-align:center;background:#1e293b}
.top input{padding:8px 12px;margin:4px;border-radius:8px;border:none}
.grid{display:flex;flex-wrap:wrap;justify-content:center;padding-bottom:80px}
video{width:320px;margin:10px;border-radius:15px;background:black}
.controls{position:fixed;bottom:0;width:100%;background:#1e293b;padding:10px;text-align:center}
button{padding:10px 16px;margin:5px;border:none;border-radius:50px;cursor:pointer;font-weight:bold}
#result{position:fixed;top:12px;right:12px;background:#16a34a;padding:10px 14px;border-radius:10px;z-index:20}
.chat{position:fixed;right:0;top:56px;width:250px;height:calc(100% - 116px);background:#111827;padding:10px;overflow:auto}
</style>
</head>
<body>
<div class="top">
<input id="username" placeholder="Username / Email"/>
<input id="room" placeholder="Room Code"/>
<button onclick="join()">Join</button>
</div>
<div class="grid" id="videos">
<video id="localVideo" autoplay playsinline muted></video>
</div>
<div id="result">Waiting verification...</div>
<div class="chat">
<h3>Chat</h3>
<div id="chatBox"></div>
<input id="msg" placeholder="Message"/>
<button onclick="sendChat()">Send</button>
</div>
<div class="controls">
<button id="muteBtn" onclick="toggleMute()">🎤 Mute</button>
<button id="screenBtn" onclick="toggleScreen()">🖥️ Share</button>
<button onclick="captureFace()">Verify Face Now</button>
</div>
<script src="/socket.io/socket.io.js"></script>
<script>
const socket = io();
let localStream, peers = {}, room, username, muted = false, sharing = false, screenTrack;

async function startCam(){
 try{
  localStream = await navigator.mediaDevices.getUserMedia({video:true,audio:true});
  document.getElementById("localVideo").srcObject=localStream;
 }catch{ alert("Camera Required!"); return; }
 localStream.getVideoTracks()[0].onended=()=>{ alert("Camera cannot be disabled!"); location.reload(); };
}

async function join(){
 username=document.getElementById("username").value;
 room=document.getElementById("room").value;
 if(!username||!room) return alert("Enter details");
 await startCam();
 socket.emit("join",{room,username});
 setInterval(captureFace,600000);
 setTimeout(captureFace,10000);
}

function captureFace(){
 const video=document.getElementById("localVideo");
 if(!video.videoWidth || !video.videoHeight || !username){
  document.getElementById("result").innerText="Status: Waiting for camera & join...";
  return;
 }
 const canvas=document.createElement("canvas");
 canvas.width=video.videoWidth; canvas.height=video.videoHeight;
 canvas.getContext("2d").drawImage(video,0,0);
 const base64=canvas.toDataURL("image/jpeg");
 document.getElementById("result").innerText="Status: Verifying face...";
 fetch("/verify",{
  method:"POST",
  headers:{"Content-Type":"application/json"},
  body:JSON.stringify({image:base64,username,roomCode:room,checkType:"manual"})
 })
 .then(res=>res.json())
 .then(data=>{
  const el = document.getElementById("result");
  el.style.background = data.status === "present" ? "#16a34a" : "#dc2626";
  el.innerText="Status: "+JSON.stringify(data);
 });
}

socket.on("users",users=>{ users.forEach(u=>createPeer(typeof u==="string"?u:u.id,true)); });
socket.on("new-user",u=>{ createPeer(typeof u==="string"?u:u.id,false); });
socket.on("offer",async(data)=>{
 createPeer(data.sender,false);
 await peers[data.sender].setRemoteDescription(data.offer);
 const ans=await peers[data.sender].createAnswer();
 await peers[data.sender].setLocalDescription(ans);
 socket.emit("answer",{answer:ans,target:data.sender});
});
socket.on("answer",async(data)=>{ await peers[data.sender].setRemoteDescription(data.answer); });
socket.on("ice",data=>{ peers[data.sender].addIceCandidate(data.candidate); });

function createPeer(id,init){
 const peer=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});
 peers[id]=peer;
 localStream.getTracks().forEach(t=>peer.addTrack(t,localStream));
 peer.ontrack=e=>{
  let v=document.getElementById(id);
  if(!v){ v=document.createElement("video"); v.id=id; v.autoplay=true; v.playsInline=true; document.getElementById("videos").appendChild(v); }
  v.srcObject=e.streams[0];
 };
 peer.onicecandidate=e=>{ if(e.candidate){ socket.emit("ice",{candidate:e.candidate,target:id}); } };
 if(init){ peer.createOffer().then(o=>{ peer.setLocalDescription(o); socket.emit("offer",{offer:o,target:id}); }); }
}
function toggleMute(){ muted=!muted; localStream.getAudioTracks()[0].enabled=!muted; document.getElementById("muteBtn").innerText=muted?"🔇 Unmute":"🎤 Mute"; }
async function toggleScreen(){
 if(!sharing){
  const screen=await navigator.mediaDevices.getDisplayMedia({video:true});
  screenTrack=screen.getVideoTracks()[0];
  for(let id in peers){ const sender=peers[id].getSenders().find(s=>s.track.kind==="video"); sender.replaceTrack(screenTrack); }
  screenTrack.onended=stopScreen; document.getElementById("screenBtn").innerText="⛔ Stop"; sharing=true;
 }else{ stopScreen(); }
}
function stopScreen(){
 for(let id in peers){ const sender=peers[id].getSenders().find(s=>s.track.kind==="video"); sender.replaceTrack(localStream.getVideoTracks()[0]); }
 document.getElementById("screenBtn").innerText="🖥️ Share"; sharing=false;
}
function sendChat(){ const msg=document.getElementById("msg").value; socket.emit("chat",{room,msg,username}); document.getElementById("msg").value=""; }
socket.on("chat",data=>{ document.getElementById("chatBox").innerHTML+="<p><b>"+data.username+":</b> "+data.msg+"</p>"; });
</script>
</body>
</html>
`);
});

// ================= SOCKET BACKEND =================
io.on("connection", (socket) => {
  socket.on("join", ({ room, username, fullName, role }) => {
    const roomCode = String(room || "GENERAL").trim().toUpperCase();
    socket.join(roomCode);
    if (!rooms[roomCode]) rooms[roomCode] = [];
    rooms[roomCode] = rooms[roomCode].filter((u) => u.id !== socket.id);
    rooms[roomCode].push({
      id: socket.id,
      username: username || socket.id,
      fullName: fullName || username || socket.id,
      role: role || "student",
    });

    const others = rooms[roomCode].filter((u) => u.id !== socket.id);
    socket.emit("users", others);
    socket.emit("break-status", getBreakState(roomCode));
    socket.to(roomCode).emit("new-user", {
      id: socket.id,
      username: username || socket.id,
      fullName: fullName || username || socket.id,
      role: role || "student",
    });
  });

  socket.on("teacher-toggle-break", ({ room, onBreak }) => {
    const roomCode = String(room || "").trim().toUpperCase();
    if (!roomCode) return;
    const activeBreak = Boolean(onBreak);
    roomBreakState[roomCode] = {
      onBreak: activeBreak,
      startedAt: activeBreak ? new Date().toISOString() : null,
    };
    // Clear active warnings on break transitions so students return cleanly
    studentWarnings[roomCode] = {};
    io.to(roomCode).emit("break-status", roomBreakState[roomCode]);
    io.to(roomCode).emit("chat", {
      room: roomCode,
      username: "System",
      msg: activeBreak
        ? "☕ Teacher started a break — AI face scanning paused."
        : "▶ Break ended — 8-second AI face scanning resumed.",
    });
  });

  socket.on("teacher-trigger-check", ({ room }) => {
    const roomCode = String(room || "").trim().toUpperCase();
    if (roomCode) {
      io.to(roomCode).emit("trigger-ai-check", { requestedAt: new Date().toISOString() });
    }
  });

  socket.on("offer", (d) => io.to(d.target).emit("offer", { offer: d.offer, sender: socket.id }));
  socket.on("answer", (d) => io.to(d.target).emit("answer", { answer: d.answer, sender: socket.id }));
  socket.on("ice", (d) => io.to(d.target).emit("ice", { candidate: d.candidate, sender: socket.id }));
  socket.on("chat", (d) => {
    const roomCode = String(d.room || "").trim().toUpperCase();
    io.to(roomCode).emit("chat", d);
  });

  socket.on("disconnect", () => {
    for (const roomId of Object.keys(rooms)) {
      const idx = rooms[roomId].findIndex((u) => u.id === socket.id);
      if (idx !== -1) {
        const left = rooms[roomId].splice(idx, 1)[0];
        io.to(roomId).emit("user-left", { id: socket.id, username: left.username });
        if (rooms[roomId].length === 0) delete rooms[roomId];
      }
    }
  });
});

// ================= LIVE FACE VERIFY =================
app.post("/verify", async (req, res) => {
  try {
    const { image, prevImage, username, fullName, roomCode, checkType } = req.body;
    if (!image || !username) return res.status(400).json({ status: "absent", error: "Missing data" });

    const normalizedRoom = String(roomCode || "GENERAL").trim().toUpperCase();

    // Pause AI scanning during teacher-approved break
    if (getBreakState(normalizedRoom).onBreak) {
      return res.json({
        status: "break",
        paused: true,
        warnings: 0,
        maxWarnings: 4,
        kicked: false,
        reason: "Class is on break — AI scan paused",
      });
    }

    const parts = image.split(",");
    const base64Data = parts.length > 1 ? parts[1] : parts[0];
    if (!base64Data) return res.status(400).json({ status: "absent", error: "Invalid image data" });

    const buffer = Buffer.from(base64Data, "base64");
    const safeName = sanitizeKey(username);
    const livePath = path.join(LIVE_DIR, `${safeName}.jpg`);
    fs.writeFileSync(livePath, buffer);

    const originalPath = resolveOriginalFacePath(username);
    if (!originalPath) {
      return res.json({ status: "absent", verified: false, reason: "Enrolled face photo not found" });
    }

    const formData = new FormData();
    formData.append("live_image", fs.createReadStream(livePath));
    formData.append("original_image", fs.createReadStream(originalPath));
    if (prevImage && typeof prevImage === "string") {
      const prevParts = prevImage.split(",");
      const prevBase64 = prevParts.length > 1 ? prevParts[1] : prevParts[0];
      if (prevBase64) {
        formData.append("prev_image", Buffer.from(prevBase64, "base64"), {
          filename: "prev.jpg",
          contentType: "image/jpeg",
        });
      }
    }

    const faceVerifyUrl = process.env.FACE_VERIFY_URL || "http://127.0.0.1:8000/verify-face";
    const response = await axios.post(faceVerifyUrl, formData, {
      headers: formData.getHeaders(),
      timeout: 30000,
    });

    const aiData = response.data || {};
    const isPresent = aiData.status === "present";
    if (!studentWarnings[normalizedRoom]) studentWarnings[normalizedRoom] = {};

    let warnings = 0;
    let kicked = false;
    let finalStatus = "present";
    let reasonText = "Face matched";

    if (isPresent) {
      studentWarnings[normalizedRoom][username] = 0;
    } else {
      warnings = (studentWarnings[normalizedRoom][username] || 0) + 1;
      studentWarnings[normalizedRoom][username] = warnings;
      kicked = warnings >= 4;
      finalStatus = kicked ? "kicked" : "absent";
      const baseReason = aiData.reason || "Face mismatch";
      reasonText = kicked
        ? `Removed from class after 4 warnings (${baseReason})`
        : `${baseReason} (Warning ${warnings}/4)`;
    }

    const record = await Attendance.create({
      roomCode: normalizedRoom,
      username,
      fullName: fullName || username,
      checkType: checkType || "periodic",
      faceStatus: isPresent ? "present" : "absent",
      faceConfidence: Number(aiData.confidence || 0),
      voiceStatus: "n/a",
      voiceConfidence: 0,
      finalStatus,
      reason: reasonText,
      time: new Date(),
      result: JSON.stringify({ ...aiData, warnings, kicked }),
    });

    await csvWriter.writeRecords([
      {
        username: `${username} (${normalizedRoom})`,
        time: record.time,
        result: record.result,
      },
    ]);

    broadcastAttendanceRecord(record.toObject());

    if (kicked) {
      studentWarnings[normalizedRoom][username] = 0;
      io.to(normalizedRoom).emit("student-kicked", {
        username,
        fullName: fullName || username,
        reason: reasonText,
        warnings,
      });
    }

    res.json({
      ...aiData,
      status: isPresent ? "present" : "absent",
      warnings,
      maxWarnings: 4,
      kicked,
      reason: reasonText,
      time: record.time,
    });
  } catch (err) {
    console.error("Verify error:", err.message);
    res.status(500).json({ status: "absent", verified: false, reason: "Verification failed" });
  }
});

// ================= START =================
const VIDEO_PORT = process.env.VIDEO_PORT || 7000;
server.listen(VIDEO_PORT, () => console.log(`Running on http://localhost:${VIDEO_PORT}`));

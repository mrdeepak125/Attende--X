import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  ScreenShare,
  MessageSquare,
  PhoneOff,
  Users,
  User,
  ShieldCheck,
  ShieldAlert,
  ScanFace,
  Download,
  ClipboardList,
  Coffee,
  Play,
  AlertTriangle,
} from 'lucide-react';
import ChatBox from '../components/ChatBox';

interface AttendanceSummaryItem {
  username: string;
  fullName: string;
  latestStatus: string;
  faceConfidence: number;
  voiceConfidence: number;
  presentChecks: number;
  failedChecks: number;
  blockedAttempts: number;
  lastReason: string;
  lastCheckTime: string;
}

interface SecurityAlertItem {
  id: string;
  username: string;
  fullName: string;
  finalStatus: string;
  reason: string;
  time: string;
}

export default function MeetingPage() {
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [sideTab, setSideTab] = useState<'chat' | 'attendance' | null>('chat');
  const [participants, setParticipants] = useState<Array<{ id: string; username: string; fullName?: string }>>([]);
  const [timer, setTimer] = useState(0);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isSharingScreen, setIsSharingScreen] = useState(false);

  const [onBreak, setOnBreak] = useState(false);
  const [warningCount, setWarningCount] = useState(0);
  const [warningBanner, setWarningBanner] = useState<string | null>(null);
  const [kickedInfo, setKickedInfo] = useState<{ reason: string } | null>(null);

  const [aiStatus, setAiStatus] = useState<{ status: string; text: string }>({
    status: 'pending',
    text: '8s AI Scan Active',
  });
  const [verifyingNow, setVerifyingNow] = useState(false);
  const [attendanceSummary, setAttendanceSummary] = useState<AttendanceSummaryItem[]>([]);
  const [alerts, setAlerts] = useState<SecurityAlertItem[]>([]);

  const videoRef = useRef<HTMLVideoElement>(null);
  const socketRef = useRef<any>(null);
  const peersRef = useRef<Record<string, RTCPeerConnection>>({});
  const localStreamRef = useRef<MediaStream | null>(null);
  const prevFrameRef = useRef<string | null>(null);
  const onBreakRef = useRef(false);
  const kickedRef = useRef(false);
  const isScanningRef = useRef(false);
  const [socket, setSocket] = useState<any>(null);
  const navigate = useNavigate();

  const userType = localStorage.getItem('userType') || 'student';
  const userName = localStorage.getItem('userName') || 'guest';
  const fullName = localStorage.getItem('fullName') || userName;
  const roomCode = (localStorage.getItem('currentRoomCode') || '').toUpperCase();
  const className = localStorage.getItem('currentClassName') || 'Live Class';
  const VIDEO_URL = import.meta.env.VITE_VIDEO_URL || 'http://localhost:7000';

  // Enforce entry gate for students so unauthorized/unverified users cannot bypass /join-room
  useEffect(() => {
    if (!roomCode) {
      navigate(userType === 'teacher' ? '/dashboard' : '/join-room', { replace: true });
      return;
    }
    if (userType === 'student' && sessionStorage.getItem('verifiedRoom') !== roomCode && !kickedRef.current) {
      navigate('/join-room', { replace: true });
    }
  }, [roomCode, userType, navigate]);

  useEffect(() => {
    const interval = setInterval(() => setTimer((prev) => prev + 1), 1000);
    return () => clearInterval(interval);
  }, []);

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return [h, m, s].map((v) => v.toString().padStart(2, '0')).join(':');
  };

  const fetchRoomAttendance = useCallback(async () => {
    if (!roomCode) return;
    try {
      const res = await fetch(`${VIDEO_URL}/api/attendance/${roomCode}`);
      if (res.ok) {
        const data = await res.json();
        setAttendanceSummary(data.summary || []);
      }
    } catch {
      // ignore
    }
  }, [roomCode, VIDEO_URL]);

  const handleAutoKick = useCallback(
    (reason: string) => {
      if (kickedRef.current) return;
      kickedRef.current = true;
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      sessionStorage.removeItem('verifiedRoom');
      sessionStorage.removeItem('entryToken');
      setKickedInfo({ reason });
      window.setTimeout(() => navigate('/join-room', { replace: true }), 4000);
    },
    [navigate]
  );

  const runAiFaceCheck = useCallback(
    async (checkType: 'periodic' | 'manual' = 'periodic') => {
      if (userType !== 'student') return;
      if (isScanningRef.current || onBreakRef.current || kickedRef.current) return;

      const video = videoRef.current;
      if (!video || !video.videoWidth || !video.videoHeight) return;

      isScanningRef.current = true;
      setVerifyingNow(true);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d')?.drawImage(video, 0, 0);
        const image = canvas.toDataURL('image/jpeg', 0.88);
        const prevImage = prevFrameRef.current;
        prevFrameRef.current = image;

        const res = await fetch(`${VIDEO_URL}/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            image,
            prevImage,
            username: userName,
            fullName,
            roomCode,
            checkType,
          }),
        });
        const data = await res.json();

        if (data.paused || data.status === 'break') {
          setWarningCount(0);
          setWarningBanner(null);
          setAiStatus({ status: 'break', text: 'Break Mode — AI Paused' });
          return;
        }

        if (data.status === 'present') {
          setWarningCount(0);
          setWarningBanner(null);
          setAiStatus({
            status: 'present',
            text: `Present (${data.confidence ?? 95}%) • 8s Scan`,
          });
        } else {
          const w = Number(data.warnings || 1);
          const msg = data.reason || 'Face missing or mismatch';
          setWarningCount(w);
          setWarningBanner(msg);
          setAiStatus({
            status: 'absent',
            text: `Absent • Warning ${w}/4`,
          });
          if (data.kicked) {
            handleAutoKick(msg);
          }
        }
        fetchRoomAttendance();
      } catch {
        setAiStatus({ status: 'absent', text: 'AI Check Offline' });
      } finally {
        isScanningRef.current = false;
        setVerifyingNow(false);
      }
    },
    [userType, userName, fullName, roomCode, VIDEO_URL, fetchRoomAttendance, handleAutoKick]
  );

  // Camera setup
  useEffect(() => {
    let active = true;
    const startCamera = async () => {
      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (!active) {
          mediaStream.getTracks().forEach((t) => t.stop());
          return;
        }
        setStream(mediaStream);
        localStreamRef.current = mediaStream;
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
        }
        if (socketRef.current && socketRef.current.connected) {
          socketRef.current.emit('join', { room: roomCode, username: userName, fullName, role: userType });
        }
      } catch (err) {
        console.error('Error accessing media devices:', err);
      }
    };

    if (!isCameraOff) {
      startCamera();
    } else if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      setStream(null);
      localStreamRef.current = null;
    }

    return () => {
      active = false;
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, [isCameraOff]);

  // Strict 8-second periodic AI face scan for students (paused automatically during Break)
  useEffect(() => {
    if (userType !== 'student') return;
    const periodicTimer = window.setInterval(() => {
      if (!onBreakRef.current && !kickedRef.current) {
        runAiFaceCheck('periodic');
      }
    }, 8000);
    return () => window.clearInterval(periodicTimer);
  }, [userType, runAiFaceCheck]);

  // Socket & WebRTC
  useEffect(() => {
    if (!roomCode) return;
    fetchRoomAttendance();

    const sock = io(VIDEO_URL);
    socketRef.current = sock;
    setSocket(sock);

    sock.on('connect', () => {
      if (localStreamRef.current) {
        sock.emit('join', { room: roomCode, username: userName, fullName, role: userType });
      }
    });

    sock.on('break-status', (state: { onBreak?: boolean }) => {
      const active = Boolean(state?.onBreak);
      onBreakRef.current = active;
      setOnBreak(active);
      if (active) {
        setWarningCount(0);
        setWarningBanner(null);
        setAiStatus({ status: 'break', text: 'Break Mode — AI Paused' });
      } else {
        setAiStatus({ status: 'pending', text: '8s AI Scan Active' });
      }
    });

    sock.on('student-kicked', (payload: { username: string; reason: string }) => {
      if (userType === 'student' && payload.username === userName) {
        handleAutoKick(payload.reason);
      } else {
        fetchRoomAttendance();
      }
    });

    sock.on('users', (users: any[]) => {
      setParticipants(users);
      users.forEach((u) => createPeer(u.id, true));
    });

    sock.on('new-user', (user: any) => {
      setParticipants((prev) => [...prev.filter((p) => p.id !== user.id), user]);
      createPeer(user.id, false);
    });

    sock.on('user-left', (user: any) => {
      setParticipants((prev) => prev.filter((p) => p.id !== user.id));
      const el = document.getElementById('remote-' + user.id);
      if (el && el.parentNode) el.parentNode.removeChild(el);
      if (peersRef.current[user.id]) {
        peersRef.current[user.id].close();
        delete peersRef.current[user.id];
      }
    });

    sock.on('offer', async (data: any) => {
      const sender = data.sender;
      if (!peersRef.current[sender]) createPeer(sender, false);
      const pc = peersRef.current[sender];
      await pc.setRemoteDescription(data.offer);
      const ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      sock.emit('answer', { answer: ans, target: sender });
    });

    sock.on('answer', async (data: any) => {
      const pc = peersRef.current[data.sender];
      if (pc) await pc.setRemoteDescription(data.answer);
    });

    sock.on('ice', async (data: any) => {
      const pc = peersRef.current[data.sender];
      if (pc) {
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (err) {
          console.warn('ICE candidate error', err);
        }
      }
    });

    sock.on('attendance-update', () => fetchRoomAttendance());

    sock.on('security-alert', (alertItem: SecurityAlertItem) => {
      setAlerts((prev) => [alertItem, ...prev].slice(0, 12));
      fetchRoomAttendance();
    });

    sock.on('trigger-ai-check', () => {
      if (userType === 'student' && !onBreakRef.current) {
        runAiFaceCheck('manual');
      }
    });

    return () => {
      sock.disconnect();
      socketRef.current = null;
      setSocket(null);
    };
  }, [roomCode]);

  const createPeer = (id: string, init: boolean) => {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    peersRef.current[id] = pc;

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => pc.addTrack(t, localStreamRef.current as MediaStream));
    }

    pc.ontrack = (e) => {
      let v = document.getElementById('remote-' + id) as HTMLVideoElement | null;
      if (!v) {
        v = document.createElement('video');
        v.id = 'remote-' + id;
        v.autoplay = true;
        v.playsInline = true;
        v.className = 'w-full h-32 rounded-xl object-cover bg-black border border-zinc-800';
        const container = document.getElementById('remoteVideos');
        if (container) container.appendChild(v);
      }
      v.srcObject = e.streams[0];
    };

    pc.onicecandidate = (e) => {
      if (e.candidate && socketRef.current) {
        socketRef.current.emit('ice', { candidate: e.candidate, target: id });
      }
    };

    if (init) {
      pc.createOffer()
        .then((o) => {
          pc.setLocalDescription(o);
          if (socketRef.current) socketRef.current.emit('offer', { offer: o, target: id });
        })
        .catch((err) => console.error(err));
    }
  };

  const toggleCamera = () => {
    if (userType !== 'teacher') return;
    setIsCameraOff(!isCameraOff);
  };

  const toggleMute = () => {
    if (stream) {
      stream.getAudioTracks().forEach((track) => {
        track.enabled = isMuted;
      });
    }
    setIsMuted(!isMuted);
  };

  const handleShareScreen = async () => {
    try {
      if (!isSharingScreen) {
        const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const screenTrack = screen.getVideoTracks()[0];
        (Object.values(peersRef.current) as RTCPeerConnection[]).forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) sender.replaceTrack(screenTrack);
        });
        screenTrack.onended = () => {
          const camTrack = localStreamRef.current?.getVideoTracks()[0];
          if (camTrack) {
            (Object.values(peersRef.current) as RTCPeerConnection[]).forEach((pc) => {
              const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
              if (sender) sender.replaceTrack(camTrack);
            });
          }
          setIsSharingScreen(false);
        };
        setIsSharingScreen(true);
      }
    } catch (err) {
      console.error('Error sharing screen:', err);
    }
  };

  const handleTeacherTriggerCheck = () => {
    if (onBreak) return;
    if (socketRef.current) {
      socketRef.current.emit('teacher-trigger-check', { room: roomCode });
    }
    fetchRoomAttendance();
  };

  const handleToggleBreak = () => {
    if (userType !== 'teacher' || !socketRef.current) return;
    socketRef.current.emit('teacher-toggle-break', { room: roomCode, onBreak: !onBreak });
  };

  const handleEndOrLeave = () => {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (userType === 'teacher') {
      navigate('/dashboard');
    } else {
      sessionStorage.removeItem('verifiedRoom');
      navigate('/join-room');
    }
  };

  return (
    <div className="h-screen bg-black flex flex-col overflow-hidden select-none relative">
      {/* Kicked Overlay */}
      {kickedInfo && (
        <div className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-md flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-zinc-900 border-2 border-red-500 rounded-3xl p-8 text-center shadow-2xl">
            <div className="w-16 h-16 rounded-full bg-red-500/20 text-red-400 flex items-center justify-center mx-auto mb-4">
              <ShieldAlert size={36} />
            </div>
            <h2 className="text-2xl font-bold text-white mb-2">Removed From Class</h2>
            <p className="text-sm text-red-300 mb-6">{kickedInfo.reason}</p>
            <button
              onClick={() => navigate('/join-room', { replace: true })}
              className="w-full py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-sm"
            >
              Return to Join Room (Re-verify to Rejoin)
            </button>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <div className="h-14 flex items-center justify-between px-6 bg-zinc-900/90 border-b border-zinc-800 z-10">
        <div className="flex items-center gap-3">
          <div className={`p-1.5 rounded-lg ${onBreak ? 'bg-amber-500/20' : 'bg-emerald-500/20'}`}>
            {onBreak ? <Coffee size={18} className="text-amber-400" /> : <ShieldCheck size={18} className="text-emerald-400" />}
          </div>
          <h2 className="text-zinc-100 font-semibold text-sm leading-tight">
            {className} <span className="text-zinc-400 font-mono text-xs ml-1">({roomCode})</span>
          </h2>
        </div>

        <div className="flex items-center gap-2.5">
          {userType === 'student' ? (
            <div
              className={`flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold border ${
                onBreak
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  : aiStatus.status === 'present'
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                  : aiStatus.status === 'absent'
                  ? 'bg-red-500/15 text-red-400 border-red-500/30'
                  : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
              }`}
            >
              <ScanFace size={14} />
              <span>{verifyingNow ? 'AI Scanning...' : aiStatus.text}</span>
              {!onBreak && (
                <button
                  onClick={() => runAiFaceCheck('manual')}
                  disabled={verifyingNow}
                  className="ml-1 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white text-[10px]"
                >
                  Scan Now
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={handleToggleBreak}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                  onBreak
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white animate-pulse'
                    : 'bg-amber-500 hover:bg-amber-600 text-zinc-950'
                }`}
              >
                {onBreak ? <Play size={14} /> : <Coffee size={14} />}
                {onBreak ? 'End Break (Start 8s AI)' : 'Give Break (Pause AI)'}
              </button>
              <button
                onClick={handleTeacherTriggerCheck}
                disabled={onBreak}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-lg text-xs font-bold flex items-center gap-1.5"
              >
                <ScanFace size={14} /> Roll-Call
              </button>
              <a
                href={`${VIDEO_URL}/api/attendance/${roomCode}/export`}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5"
              >
                <Download size={14} /> CSV
              </a>
            </div>
          )}

          <div className="flex items-center gap-2 px-3 py-1 bg-zinc-800 rounded-md">
            <div className={`w-2 h-2 rounded-full ${onBreak ? 'bg-amber-400' : 'bg-red-500 animate-pulse'}`} />
            <span className="text-zinc-300 font-mono text-xs">{formatTime(timer)}</span>
          </div>
        </div>
      </div>

      {/* Main Area */}
      <div className="flex-1 flex overflow-hidden relative">
        <div className="flex-1 flex flex-col items-center justify-center p-4 bg-zinc-950 relative overflow-hidden">
          {/* Break Banner */}
          {onBreak && (
            <div className="w-full max-w-5xl mb-3 p-3.5 bg-amber-500/15 border border-amber-400/50 rounded-xl flex items-center justify-between text-amber-200 text-xs font-semibold">
              <div className="flex items-center gap-2">
                <Coffee size={18} className="text-amber-400 shrink-0" />
                <span>
                  BREAK TIME — Teacher paused AI scanning. Students can drink water or step away without warnings or absent marks.
                </span>
              </div>
              {userType === 'teacher' && (
                <button onClick={handleToggleBreak} className="px-3 py-1 bg-amber-400 text-zinc-950 rounded-lg font-bold">
                  Resume Class
                </button>
              )}
            </div>
          )}

          {/* Student Escalating Warning Banner */}
          {userType === 'student' && !onBreak && warningCount > 0 && warningBanner && (
            <div className="w-full max-w-5xl mb-3 p-3.5 bg-red-600/20 border-2 border-red-500 rounded-xl flex items-center justify-between text-red-100 text-xs animate-pulse">
              <div className="flex items-center gap-2.5">
                <AlertTriangle size={20} className="text-red-400 shrink-0" />
                <span>
                  <strong className="text-red-300">AI WARNING {warningCount}/4 (MARKED ABSENT):</strong> {warningBanner}. Keep your face clearly visible in camera or you will be kicked out after 4 warnings!
                </span>
              </div>
            </div>
          )}

          {/* Teacher Security Alert Banner */}
          {userType === 'teacher' && alerts.length > 0 && (
            <div className="w-full max-w-5xl mb-3 p-3 bg-red-500/15 border border-red-500/40 rounded-xl flex items-center justify-between text-red-200 text-xs">
              <div className="flex items-center gap-2">
                <ShieldAlert size={16} className="text-red-400 shrink-0" />
                <span>
                  <strong>Security Alert:</strong> {alerts[0].fullName} — {alerts[0].reason}
                </span>
              </div>
              <button onClick={() => setSideTab('attendance')} className="underline font-bold">
                View Attendance
              </button>
            </div>
          )}

          <div className="w-full h-full max-w-5xl aspect-video bg-zinc-900 rounded-2xl overflow-hidden shadow-2xl border border-zinc-800 relative">
            {isCameraOff ? (
              <div className="w-full h-full flex flex-col items-center justify-center gap-4">
                <div className="w-32 h-32 bg-zinc-800 rounded-full flex items-center justify-center border-4 border-zinc-700">
                  <User size={64} className="text-zinc-600" />
                </div>
                <p className="text-zinc-500 font-medium">Camera is off</p>
              </div>
            ) : (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover scale-x-[-1]"
              />
            )}

            <div className="absolute bottom-4 left-4 px-3 py-1.5 bg-black/60 backdrop-blur-md rounded-lg text-white text-xs font-medium border border-white/10">
              {fullName} ({userType})
            </div>

            {userType === 'student' && (
              <div className="absolute top-4 right-4 px-3 py-1.5 bg-black/65 backdrop-blur-md rounded-lg text-[11px] font-bold border border-white/10 text-zinc-200">
                {onBreak ? '☕ Break: AI Paused' : `Warnings: ${warningCount}/4 • Scan: Every 8s`}
              </div>
            )}
          </div>
        </div>

        {/* Right Side Panel */}
        {sideTab && (
          <div className="w-84 flex flex-col border-l border-zinc-800 bg-zinc-900">
            <div className="flex border-b border-zinc-800">
              <button
                onClick={() => setSideTab('chat')}
                className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider ${
                  sideTab === 'chat' ? 'text-indigo-400 border-b-2 border-indigo-400 bg-zinc-800/40' : 'text-zinc-400'
                }`}
              >
                Chat & Videos ({participants.length + 1})
              </button>
              <button
                onClick={() => {
                  setSideTab('attendance');
                  fetchRoomAttendance();
                }}
                className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider ${
                  sideTab === 'attendance' ? 'text-emerald-400 border-b-2 border-emerald-400 bg-zinc-800/40' : 'text-zinc-400'
                }`}
              >
                AI Attendance ({attendanceSummary.length})
              </button>
            </div>

            {sideTab === 'chat' ? (
              <div className="flex-1 flex flex-col overflow-hidden">
                <div className="p-3 border-b border-zinc-800 max-h-48 overflow-y-auto">
                  <div className="text-[11px] font-bold text-zinc-400 uppercase mb-2">
                    In Room: {participants.length + 1}
                  </div>
                  <div id="remoteVideos" className="grid grid-cols-1 gap-2" />
                  <ul className="text-xs text-zinc-300 space-y-1 mt-2">
                    <li>• {fullName} (You)</li>
                    {participants.map((p) => (
                      <li key={p.id}>• {p.fullName || p.username}</li>
                    ))}
                  </ul>
                </div>
                <div className="flex-1 overflow-hidden">
                  <ChatBox socket={socket} room={roomCode} username={fullName} />
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-zinc-300 uppercase">Verified Students</h4>
                  <button onClick={fetchRoomAttendance} className="text-[11px] text-indigo-400 hover:underline">
                    Refresh
                  </button>
                </div>

                {attendanceSummary.length === 0 ? (
                  <p className="text-xs text-zinc-500">No biometric checks recorded in this room yet.</p>
                ) : (
                  attendanceSummary.map((item) => (
                    <div key={item.username} className="p-3 rounded-xl bg-zinc-800/80 border border-zinc-700 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-white truncate max-w-[150px]">{item.fullName}</span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                            item.latestStatus === 'present'
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : 'bg-red-500/20 text-red-400'
                          }`}
                        >
                          {item.latestStatus}
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-400 flex justify-between">
                        <span>Face: {item.faceConfidence}%</span>
                        <span>Voice: {item.voiceConfidence ? `${item.voiceConfidence}%` : 'N/A'}</span>
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        OK: {item.presentChecks} • Fails: {item.failedChecks} • Blocked: {item.blockedAttempts}
                      </div>
                      {item.latestStatus !== 'present' && item.lastReason && (
                        <p className="text-[10px] text-red-400">{item.lastReason}</p>
                      )}
                    </div>
                  ))
                )}

                {alerts.length > 0 && (
                  <div className="pt-3 border-t border-zinc-800 space-y-2">
                    <h4 className="text-xs font-bold text-red-400 uppercase">Warnings & Security Alerts</h4>
                    {alerts.map((a) => (
                      <div key={a.id} className="p-2.5 rounded-lg bg-red-950/60 border border-red-800/50 text-[11px] text-red-200">
                        <strong>{a.fullName}:</strong> {a.reason}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="h-20 bg-zinc-900 flex items-center justify-between px-8 border-t border-zinc-800 z-10">
        <div className="flex items-center gap-3 w-1/4">
          <button
            onClick={() => setSideTab(sideTab === 'attendance' ? null : 'attendance')}
            className={`p-3 rounded-xl transition-all relative ${
              sideTab === 'attendance' ? 'bg-emerald-600 text-white' : 'text-zinc-400 hover:bg-zinc-800'
            }`}
            title="Live AI Attendance"
          >
            <ClipboardList size={20} />
          </button>
          <button
            onClick={() => setSideTab(sideTab === 'chat' ? null : 'chat')}
            className="p-3 text-zinc-400 hover:bg-zinc-800 rounded-xl transition-all relative"
          >
            <Users size={20} />
            <span className="absolute top-1.5 right-1.5 w-4 h-4 bg-indigo-600 text-[10px] flex items-center justify-center rounded-full text-white font-bold">
              {participants.length + 1}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={toggleMute}
            className={`p-3.5 rounded-2xl transition-all flex flex-col items-center gap-1 min-w-[76px] ${
              isMuted ? 'bg-red-500/10 text-red-500' : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
            }`}
          >
            {isMuted ? <MicOff size={22} /> : <Mic size={22} />}
            <span className="text-[10px] font-bold uppercase">{isMuted ? 'Unmute' : 'Mute'}</span>
          </button>

          {userType === 'teacher' ? (
            <button
              onClick={toggleCamera}
              className={`p-3.5 rounded-2xl transition-all flex flex-col items-center gap-1 min-w-[76px] ${
                isCameraOff ? 'bg-red-500/10 text-red-500' : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
              }`}
            >
              {isCameraOff ? <VideoOff size={22} /> : <Video size={22} />}
              <span className="text-[10px] font-bold uppercase">{isCameraOff ? 'Start Cam' : 'Stop Cam'}</span>
            </button>
          ) : (
            <div className="p-3.5 bg-zinc-900/50 text-zinc-500 rounded-2xl flex flex-col items-center gap-1 min-w-[76px] border border-zinc-800">
              <Video size={22} className="text-emerald-500" />
              <span className="text-[10px] font-bold uppercase">Cam Locked</span>
            </div>
          )}

          <button
            onClick={handleShareScreen}
            className={`p-3.5 rounded-2xl transition-all flex flex-col items-center gap-1 min-w-[76px] ${
              isSharingScreen ? 'bg-indigo-600 text-white' : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
            }`}
          >
            <ScreenShare size={22} />
            <span className="text-[10px] font-bold uppercase">Share</span>
          </button>

          <button
            onClick={() => setSideTab(sideTab === 'chat' ? null : 'chat')}
            className={`p-3.5 rounded-2xl transition-all flex flex-col items-center gap-1 min-w-[76px] ${
              sideTab === 'chat' ? 'bg-indigo-600 text-white' : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
            }`}
          >
            <MessageSquare size={22} />
            <span className="text-[10px] font-bold uppercase">Chat</span>
          </button>

          <div className="w-px h-8 bg-zinc-800 mx-1" />

          <button
            onClick={handleEndOrLeave}
            className="p-3.5 bg-red-600 hover:bg-red-700 text-white rounded-2xl transition-all flex flex-col items-center gap-1 min-w-[76px]"
          >
            <PhoneOff size={22} />
            <span className="text-[10px] font-bold uppercase">{userType === 'teacher' ? 'End Class' : 'Leave'}</span>
          </button>
        </div>

        <div className="w-1/4 flex justify-end">
          <div className="px-4 py-2 bg-zinc-800/60 rounded-lg border border-zinc-700">
            <p className="text-zinc-500 text-[10px] uppercase font-bold tracking-widest">Room Code</p>
            <p className="text-zinc-100 text-xs font-mono font-bold">{roomCode}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

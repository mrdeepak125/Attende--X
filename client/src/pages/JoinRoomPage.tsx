import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Hash,
  ArrowRight,
  ShieldCheck,
  ShieldAlert,
  Camera,
  Mic,
  CheckCircle2,
  ScanFace,
  RefreshCw,
  ArrowLeft,
  Volume2,
} from 'lucide-react';
import { motion } from 'motion/react';
import Navbar from '../components/Navbar';
import { pickChallengePhrase, recordWavAudio } from '../utils/audioRecorder';

interface GateResult {
  verified: boolean;
  message: string;
  face?: { status?: string; verified?: boolean; confidence?: number; reason?: string };
  voice?: { status?: string; verified?: boolean; confidence?: number; reason?: string };
}

export default function JoinRoomPage() {
  const [code, setCode] = useState(['', '', '', '']);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const navigate = useNavigate();

  const token = localStorage.getItem('token') || '';
  const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';
  const AUTH_URL = import.meta.env.VITE_AUTH_URL || 'http://localhost:5000/api/auth';
  const VIDEO_URL = import.meta.env.VITE_VIDEO_URL || 'http://localhost:7000';

  const [faceEnrolled, setFaceEnrolled] = useState(localStorage.getItem('faceEnrolled') === 'true');
  const [voiceEnrolled, setVoiceEnrolled] = useState(localStorage.getItem('voiceEnrolled') === 'true');

  const [step, setStep] = useState<'code' | 'gate'>('code');
  const [roomError, setRoomError] = useState('');
  const [checkingRoom, setCheckingRoom] = useState(false);
  const [classInfo, setClassInfo] = useState<{ roomCode: string; className: string; teacherName: string } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [challengePhrase, setChallengePhrase] = useState(() => pickChallengePhrase(true));
  const [verifying, setVerifying] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [progress, setProgress] = useState(0);
  const [gateResult, setGateResult] = useState<GateResult | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${AUTH_URL}/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          const u = data.user || {};
          setFaceEnrolled(Boolean(u.faceEnrolled));
          setVoiceEnrolled(Boolean(u.voiceEnrolled));
          localStorage.setItem('faceEnrolled', String(Boolean(u.faceEnrolled)));
          localStorage.setItem('voiceEnrolled', String(Boolean(u.voiceEnrolled)));
        }
      } catch (err) {
        console.error(err);
      }
    })();
  }, []);

  useEffect(() => {
    if (step !== 'gate') {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      return;
    }

    let active = true;
    (async () => {
      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
          audio: false,
        });
        if (!active) {
          mediaStream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = mediaStream;
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
        }
      } catch {
        setGateResult({
          verified: false,
          message: 'Camera access denied! Camera permission is mandatory to enter class.',
        });
      }
    })();

    return () => {
      active = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [step]);

  const handleChange = (index: number, value: string) => {
    const upperValue = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const newCode = [...code];
    newCode[index] = upperValue ? upperValue[upperValue.length - 1] : '';
    setCode(newCode);
    setRoomError('');

    if (upperValue && index < 3) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && !code[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleCheckRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const fullCode = code.join('');
    if (fullCode.length !== 4) return;

    if (!faceEnrolled || !voiceEnrolled) {
      navigate('/biometric-setup');
      return;
    }

    setCheckingRoom(true);
    setRoomError('');
    try {
      const res = await fetch(`${VIDEO_URL}/api/classes/${fullCode}`);
      const data = await res.json();
      if (!res.ok || !data.exists) {
        setRoomError(data.message || 'Class room not found. Ask your teacher for the active code.');
        return;
      }
      setClassInfo(data.classSession);
      setChallengePhrase(pickChallengePhrase(true));
      setGateResult(null);
      setStep('gate');
    } catch {
      setRoomError('Could not connect to classroom server.');
    } finally {
      setCheckingRoom(false);
    }
  };

  const captureFrame = (): string | null => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.9);
  };

  const handleVerifyEntry = async () => {
    if (!classInfo) return;
    const prevImage = captureFrame();
    if (!prevImage) {
      setGateResult({ verified: false, message: 'Camera frame not ready. Please wait 1 second.' });
      return;
    }

    setVerifying(true);
    setGateResult(null);
    setProgress(0);

    try {
      // Record 3.8s live voice while user reads passphrase; capture second frame for liveness
      const wavBlob = await recordWavAudio(3800, setMicLevel, setProgress);
      const liveImage = captureFrame() || prevImage;

      const formData = new FormData();
      formData.append('roomCode', classInfo.roomCode);
      formData.append('liveImage', liveImage);
      formData.append('prevImage', prevImage);
      formData.append('audio', wavBlob, 'entry_voice.wav');

      const res = await fetch(`${BACKEND_URL}/api/biometrics/verify-entry`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      const data: GateResult & { entryToken?: string; needsEnrollment?: boolean } = await res.json();

      if (data.needsEnrollment) {
        navigate('/biometric-setup');
        return;
      }

      setGateResult(data);

      if (res.ok && data.verified && data.entryToken) {
        localStorage.setItem('currentRoomCode', classInfo.roomCode);
        localStorage.setItem('currentClassName', classInfo.className);
        sessionStorage.setItem('verifiedRoom', classInfo.roomCode);
        sessionStorage.setItem('entryToken', data.entryToken);

        setTimeout(() => {
          if (streamRef.current) {
            streamRef.current.getTracks().forEach((t) => t.stop());
            streamRef.current = null;
          }
          navigate('/meeting');
        }, 1200);
      }
    } catch {
      setGateResult({
        verified: false,
        message: 'Verification request failed. Ensure AI & Backend services are running.',
      });
    } finally {
      setVerifying(false);
    }
  };

  const handleLogout = () => {
    localStorage.clear();
    sessionStorage.clear();
    navigate('/login');
  };

  const enrolled = faceEnrolled && voiceEnrolled;

  return (
    <div className="min-h-screen bg-zinc-50 pt-16">
      <Navbar userType="student" onLogout={handleLogout} />

      <div className="max-w-3xl mx-auto px-6 py-10 flex flex-col items-center justify-center min-h-[calc(100vh-64px)]">
        {!enrolled && (
          <div className="w-full mb-6 p-4 bg-amber-50 border border-amber-200 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-amber-900 text-sm">
              <ScanFace className="text-amber-600 shrink-0" size={22} />
              <span>
                <strong>Biometric Setup Pending:</strong> Scan your Face & Voice first before entering any class.
              </span>
            </div>
            <button
              onClick={() => navigate('/biometric-setup')}
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shrink-0"
            >
              Setup Now
            </button>
          </div>
        )}

        {step === 'code' ? (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-md bg-white rounded-3xl shadow-xl border border-zinc-200 overflow-hidden"
          >
            <div className="p-8">
              <div className="text-center mb-8">
                <div className="w-16 h-16 bg-indigo-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
                  <Hash className="text-indigo-600" size={32} />
                </div>
                <h1 className="text-3xl font-bold text-zinc-900 mb-2">Join a Class</h1>
                <p className="text-zinc-500 text-sm">Enter your teacher's 4-digit room code. Face & Voice verification is required before entry.</p>
              </div>

              <form onSubmit={handleCheckRoom} className="space-y-6">
                <div className="flex justify-center gap-4">
                  {code.map((char, index) => (
                    <input
                      key={index}
                      ref={(el) => {
                        inputRefs.current[index] = el;
                      }}
                      type="text"
                      maxLength={1}
                      value={char}
                      onChange={(e) => handleChange(index, e.target.value)}
                      onKeyDown={(e) => handleKeyDown(index, e)}
                      className="w-14 h-16 text-center text-2xl font-bold bg-zinc-50 border-2 border-zinc-200 rounded-xl focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 outline-none transition-all uppercase font-mono"
                      placeholder="•"
                    />
                  ))}
                </div>

                {roomError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-semibold text-red-700 text-center">
                    {roomError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={code.some((char) => !char) || checkingRoom}
                  className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-4 rounded-xl shadow-lg shadow-indigo-500/30 transition-all flex items-center justify-center gap-2 group"
                >
                  {checkingRoom ? 'Checking Room...' : 'Proceed to AI Entry Gate'}
                  <ArrowRight size={20} className="group-hover:translate-x-1 transition-transform" />
                </button>
              </form>

              <div className="mt-6 flex items-center justify-between p-3.5 bg-zinc-50 rounded-2xl border border-zinc-200 text-xs">
                <span className="text-zinc-600 font-medium">
                  Biometric Status: {enrolled ? 'Face & Voice Ready ✅' : 'Not Enrolled'}
                </span>
                <button
                  type="button"
                  onClick={() => navigate('/biometric-setup')}
                  className="text-indigo-600 font-bold hover:underline"
                >
                  {enrolled ? 'Re-scan ID' : 'Enroll Now'}
                </button>
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full bg-white rounded-3xl shadow-xl border border-zinc-200 overflow-hidden p-6 sm:p-8"
          >
            <div className="flex items-center justify-between mb-6">
              <button
                onClick={() => setStep('code')}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-500 hover:text-indigo-600"
              >
                <ArrowLeft size={17} /> Change Room
              </button>
              <div className="text-right">
                <span className="text-xs font-bold uppercase tracking-wider text-indigo-600 bg-indigo-50 px-3 py-1 rounded-full">
                  Room {classInfo?.roomCode} • {classInfo?.className}
                </span>
              </div>
            </div>

            <div className="text-center mb-6">
              <h2 className="text-2xl font-bold text-zinc-900">AI Biometric Entry Gate</h2>
              <p className="text-sm text-zinc-500">
                Look into the camera and read the challenge phrase below to prove you are the registered student.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
              <div className="relative aspect-video bg-zinc-900 rounded-2xl overflow-hidden border border-zinc-200">
                <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover scale-x-[-1]" />
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="w-36 h-44 rounded-full border-2 border-dashed border-emerald-400/80" />
                </div>
                <div className="absolute top-3 left-3 px-2.5 py-1 bg-black/60 backdrop-blur rounded-lg text-white text-[11px] font-semibold flex items-center gap-1.5">
                  <Camera size={13} className="text-emerald-400" /> Live Liveness Camera
                </div>
              </div>

              <div className="space-y-4">
                <div className="p-5 bg-indigo-50 border border-indigo-100 rounded-2xl">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold text-indigo-600 uppercase tracking-wider flex items-center gap-1.5">
                      <Volume2 size={14} /> Speak this phrase while scanning:
                    </span>
                    <button
                      type="button"
                      onClick={() => setChallengePhrase(pickChallengePhrase(false))}
                      className="text-[11px] font-semibold text-indigo-600 hover:underline"
                    >
                      Try alternate phrase
                    </button>
                  </div>
                  <p className="text-lg font-bold text-zinc-900">“{challengePhrase}”</p>

                  <div className="mt-4 space-y-1.5">
                    <div className="flex justify-between text-xs text-zinc-500 font-medium">
                      <span className="flex items-center gap-1"><Mic size={13} /> Voice Capture</span>
                      <span>{verifying ? `${progress}%` : '3.8s check'}</span>
                    </div>
                    <div className="h-2.5 bg-white rounded-full overflow-hidden border border-indigo-100">
                      <div
                        className="h-full bg-gradient-to-r from-indigo-500 to-emerald-500 transition-all duration-75"
                        style={{ width: `${verifying ? Math.max(8, micLevel) : 0}%` }}
                      />
                    </div>
                  </div>
                </div>

                <button
                  onClick={handleVerifyEntry}
                  disabled={verifying}
                  className="w-full py-4 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold shadow-lg shadow-indigo-600/25 flex items-center justify-center gap-2 transition-all"
                >
                  {verifying ? <RefreshCw size={19} className="animate-spin" /> : <ShieldCheck size={19} />}
                  {verifying ? 'Scanning Face & Voice (Speak Now)...' : 'Verify Face & Voice to Enter'}
                </button>
              </div>
            </div>

            {gateResult && (
              <div
                className={`mt-6 p-5 rounded-2xl border ${
                  gateResult.verified
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                <div className="flex items-center gap-3 mb-2">
                  {gateResult.verified ? (
                    <CheckCircle2 className="text-emerald-600 shrink-0" size={24} />
                  ) : (
                    <ShieldAlert className="text-red-600 shrink-0" size={24} />
                  )}
                  <h3 className="font-bold text-base">
                    {gateResult.verified ? 'IDENTITY VERIFIED — ACCESS GRANTED' : 'ACCESS DENIED — ENTRY BLOCKED'}
                  </h3>
                </div>
                <p className="text-sm font-medium mb-3">{gateResult.message}</p>

                {(gateResult.face || gateResult.voice) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="bg-white/80 rounded-xl p-3 border border-black/5">
                      <span className="font-bold block mb-0.5">Face Check (Facenet + Liveness)</span>
                      <span className={gateResult.face?.verified ? 'text-emerald-700 font-bold' : 'text-red-700 font-bold'}>
                        {gateResult.face?.verified
                          ? `Matched (${gateResult.face.confidence ?? 0}%)`
                          : `${gateResult.face?.reason || 'Mismatch'} (${gateResult.face?.confidence ?? 0}%)`}
                      </span>
                    </div>
                    <div className="bg-white/80 rounded-xl p-3 border border-black/5">
                      <span className="font-bold block mb-0.5">Voice Check (MFCC + Pitch)</span>
                      <span className={gateResult.voice?.verified ? 'text-emerald-700 font-bold' : 'text-red-700 font-bold'}>
                        {gateResult.voice?.verified
                          ? `Matched (${gateResult.voice.confidence ?? 0}%)`
                          : `${gateResult.voice?.reason || 'Mismatch'} (${gateResult.voice?.confidence ?? 0}%)`}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </motion.div>
        )}
      </div>
    </div>
  );
}

import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Camera,
  Mic,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  RefreshCw,
  ShieldCheck,
  Volume2,
} from 'lucide-react';
import { motion } from 'motion/react';
import Navbar from '../components/Navbar';
import { ENROLL_VOICE_PHRASE, recordWavAudio } from '../utils/audioRecorder';

export default function BiometricSetupPage() {
  const navigate = useNavigate();
  const token = localStorage.getItem('token') || '';
  const userType = localStorage.getItem('userType') || 'student';
  const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';
  const AUTH_URL = import.meta.env.VITE_AUTH_URL || 'http://localhost:5000/api/auth';

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [faceEnrolled, setFaceEnrolled] = useState(localStorage.getItem('faceEnrolled') === 'true');
  const [voiceEnrolled, setVoiceEnrolled] = useState(localStorage.getItem('voiceEnrolled') === 'true');
  const [facePreviewUrl, setFacePreviewUrl] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState('');

  const [scanningFace, setScanningFace] = useState(false);
  const [faceMessage, setFaceMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [recordingVoice, setRecordingVoice] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [recordProgress, setRecordProgress] = useState(0);
  const [voiceMessage, setVoiceMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadFacePreview = async () => {
    try {
      const res = await fetch(`${BACKEND_URL}/api/biometrics/face-preview`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const blob = await res.blob();
        setFacePreviewUrl(URL.createObjectURL(blob));
      }
    } catch {
      // ignore if not enrolled yet
    }
  };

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
          if (u.faceEnrolled) loadFacePreview();
        }
      } catch (err) {
        console.error(err);
      }
    })();
  }, []);

  useEffect(() => {
    let active = true;
    const startCamera = async () => {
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
      } catch (err) {
        setCameraError('Camera access is required to scan your face.');
      }
    };
    startCamera();

    return () => {
      active = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const handleScanFace = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setFaceMessage({ type: 'err', text: 'Camera is still warming up. Please wait 1 second.' });
      return;
    }

    setScanningFace(true);
    setFaceMessage(null);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(video, 0, 0);
      const base64 = canvas.toDataURL('image/jpeg', 0.92);

      const res = await fetch(`${BACKEND_URL}/api/biometrics/enroll-face`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ image: base64 }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFaceMessage({ type: 'err', text: data.message || 'Face quality check failed' });
        return;
      }

      setFaceEnrolled(true);
      localStorage.setItem('faceEnrolled', 'true');
      setFacePreviewUrl(base64);
      setFaceMessage({
        type: 'ok',
        text: `Face scanned & verified! (Confidence: ${data.quality?.confidence ?? 98}%, Sharpness: ${data.quality?.sharpness ?? 'OK'})`,
      });
    } catch (err) {
      setFaceMessage({ type: 'err', text: 'Could not reach AI face enrollment service.' });
    } finally {
      setScanningFace(false);
    }
  };

  const handleRecordVoice = async () => {
    setRecordingVoice(true);
    setVoiceMessage(null);
    setRecordProgress(0);
    try {
      const wavBlob = await recordWavAudio(3800, setMicLevel, setRecordProgress);
      const formData = new FormData();
      formData.append('audio', wavBlob, 'voice_enroll.wav');

      const res = await fetch(`${BACKEND_URL}/api/biometrics/enroll-voice`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        setVoiceMessage({ type: 'err', text: data.message || 'Voice recording unclear. Try again.' });
        return;
      }

      setVoiceEnrolled(true);
      localStorage.setItem('voiceEnrolled', 'true');
      setVoiceMessage({
        type: 'ok',
        text: `Voiceprint enrolled! (${data.voice?.speech_seconds ?? 2}s clear speech, Pitch: ${data.voice?.f0 ?? '-'} Hz)`,
      });
    } catch (err) {
      setVoiceMessage({ type: 'err', text: 'Microphone access failed or AI voice service unavailable.' });
    } finally {
      setRecordingVoice(false);
    }
  };

  const handleContinue = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    navigate(userType === 'teacher' ? '/dashboard' : '/join-room');
  };

  const handleLogout = () => {
    localStorage.clear();
    sessionStorage.clear();
    navigate('/login');
  };

  const bothDone = faceEnrolled && voiceEnrolled;

  return (
    <div className="min-h-screen bg-zinc-50 pt-16 pb-12">
      <Navbar userType={userType} onLogout={handleLogout} />

      <div className="max-w-5xl mx-auto px-6 py-8">
        <div className="mb-8 text-center">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-indigo-50 text-indigo-700 text-xs font-bold uppercase tracking-wider mb-3 border border-indigo-100">
            <ShieldCheck size={15} />
            Step 1: Biometric Identity Enrollment
          </div>
          <h1 className="text-3xl font-bold text-zinc-900">Register Your Face & Voice ID</h1>
          <p className="text-zinc-500 mt-1 max-w-2xl mx-auto text-sm">
            Before entering any class, Attende-X scans your live face and voiceprint so no unauthorized person or proxy can join under your account.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Face Enrollment Card */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-white rounded-3xl border border-zinc-200 shadow-sm p-6 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
                    <Camera size={20} />
                  </div>
                  <div>
                    <h2 className="font-bold text-zinc-900">1. Face Photo Scan</h2>
                    <p className="text-xs text-zinc-500">Single face, front lighting, look straight</p>
                  </div>
                </div>
                {faceEnrolled && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold">
                    <CheckCircle2 size={14} /> Enrolled
                  </span>
                )}
              </div>

              <div className="relative aspect-video bg-zinc-900 rounded-2xl overflow-hidden border border-zinc-200 mb-4">
                {cameraError ? (
                  <div className="w-full h-full flex items-center justify-center text-red-400 text-sm p-4 text-center">
                    {cameraError}
                  </div>
                ) : (
                  <>
                    <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover scale-x-[-1]" />
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <div className="w-40 h-52 rounded-full border-2 border-dashed border-indigo-400/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.22)]" />
                    </div>
                  </>
                )}

                {facePreviewUrl && (
                  <div className="absolute bottom-3 right-3 bg-white/95 p-1 rounded-xl shadow-lg border border-zinc-200 flex items-center gap-2">
                    <img src={facePreviewUrl} alt="Enrolled Face" className="w-12 h-12 rounded-lg object-cover" />
                    <span className="text-[10px] font-bold text-emerald-700 pr-2">Saved ID</span>
                  </div>
                )}
              </div>

              {faceMessage && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium mb-4 flex items-start gap-2 ${
                    faceMessage.type === 'ok'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-red-50 text-red-700 border border-red-200'
                  }`}
                >
                  {faceMessage.type === 'ok' ? <CheckCircle2 size={16} className="shrink-0 mt-0.5" /> : <AlertCircle size={16} className="shrink-0 mt-0.5" />}
                  <span>{faceMessage.text}</span>
                </div>
              )}
            </div>

            <button
              onClick={handleScanFace}
              disabled={scanningFace || Boolean(cameraError)}
              className="w-full py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-sm shadow-lg shadow-indigo-600/20 flex items-center justify-center gap-2 transition-all"
            >
              {scanningFace ? <RefreshCw size={18} className="animate-spin" /> : <Camera size={18} />}
              {scanningFace ? 'AI Scanning Face...' : faceEnrolled ? 'Re-Scan Face Photo' : 'Capture & Scan Face'}
            </button>
          </motion.div>

          {/* Voice Enrollment Card */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
            className="bg-white rounded-3xl border border-zinc-200 shadow-sm p-6 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-violet-100 text-violet-600 flex items-center justify-center">
                    <Mic size={20} />
                  </div>
                  <div>
                    <h2 className="font-bold text-zinc-900">2. Voiceprint Sample</h2>
                    <p className="text-xs text-zinc-500">Speak clearly for 3.8 seconds</p>
                  </div>
                </div>
                {voiceEnrolled && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold">
                    <CheckCircle2 size={14} /> Enrolled
                  </span>
                )}
              </div>

              <div className="bg-gradient-to-br from-violet-50 to-indigo-50 border border-indigo-100 rounded-2xl p-6 mb-4">
                <div className="flex items-center gap-2 text-xs font-bold text-indigo-600 uppercase tracking-wider mb-2">
                  <Volume2 size={15} /> Read this sentence aloud:
                </div>
                <p className="text-lg font-bold text-zinc-900 leading-snug">
                  “{ENROLL_VOICE_PHRASE}”
                </p>

                <div className="mt-6 space-y-2">
                  <div className="flex justify-between text-xs text-zinc-500 font-medium">
                    <span>Microphone Signal</span>
                    <span>{recordingVoice ? `${recordProgress}%` : voiceEnrolled ? 'Voiceprint Ready' : 'Idle'}</span>
                  </div>
                  <div className="h-3 bg-white rounded-full overflow-hidden border border-indigo-100 p-0.5">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-600 transition-all duration-75"
                      style={{ width: `${recordingVoice ? Math.max(8, micLevel) : voiceEnrolled ? 100 : 0}%` }}
                    />
                  </div>
                  {recordingVoice && (
                    <div className="h-1.5 bg-indigo-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-100"
                        style={{ width: `${recordProgress}%` }}
                      />
                    </div>
                  )}
                </div>
              </div>

              {voiceMessage && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium mb-4 flex items-start gap-2 ${
                    voiceMessage.type === 'ok'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-red-50 text-red-700 border border-red-200'
                  }`}
                >
                  {voiceMessage.type === 'ok' ? <CheckCircle2 size={16} className="shrink-0 mt-0.5" /> : <AlertCircle size={16} className="shrink-0 mt-0.5" />}
                  <span>{voiceMessage.text}</span>
                </div>
              )}
            </div>

            <button
              onClick={handleRecordVoice}
              disabled={recordingVoice}
              className="w-full py-3.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white font-bold text-sm shadow-lg shadow-violet-600/20 flex items-center justify-center gap-2 transition-all"
            >
              {recordingVoice ? <RefreshCw size={18} className="animate-spin" /> : <Mic size={18} />}
              {recordingVoice ? 'Listening (Speak Now)...' : voiceEnrolled ? 'Re-Record Voice Sample' : 'Record Voice (3.8s)'}
            </button>
          </motion.div>
        </div>

        <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-4">
          <button
            onClick={handleContinue}
            disabled={!bothDone && userType !== 'teacher'}
            className="px-8 py-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold shadow-xl shadow-emerald-600/20 flex items-center gap-2 transition-all"
          >
            {bothDone
              ? `Continue to ${userType === 'teacher' ? 'Teacher Dashboard' : 'Join Classroom'}`
              : 'Complete Both Face & Voice Scans to Continue'}
            <ArrowRight size={20} />
          </button>

          {userType === 'teacher' && !bothDone && (
            <button
              onClick={handleContinue}
              className="px-6 py-4 rounded-2xl bg-white border border-zinc-200 text-zinc-700 font-semibold hover:bg-zinc-50 transition-all text-sm"
            >
              Skip to Teacher Dashboard
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

import React, { useState, useRef } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { ShieldCheck, ArrowLeft } from 'lucide-react';
import { motion } from 'motion/react';

export default function OTPVerifyPage() {
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const navigate = useNavigate();
  const location = useLocation();
  const email = location.state?.email || 'your email';
  const action = location.state?.action || 'signup';
  const AUTH_URL = import.meta.env.VITE_AUTH_URL || 'http://localhost:5000/api/auth';

  const handleChange = (index: number, value: string) => {
    if (value.length > 1) value = value[value.length - 1];
    const newOtp = [...otp];
    newOtp[index] = value;
    setOtp(newOtp);

    if (value && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otp.every((digit) => digit !== '')) return;

    try {
      const code = otp.join('');
      const res = await fetch(`${AUTH_URL}/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp: code, action }),
      });
      const data = await res.json();
      if (!res.ok) return alert(data.message || 'OTP verification failed');

      if (action === 'signup') {
        if (data.token) {
          localStorage.setItem('token', data.token);
          const user = data.user || {};
          const role = user.role || localStorage.getItem('userType') || 'student';
          localStorage.setItem('userName', user.email || email);
          localStorage.setItem('fullName', user.fullName || localStorage.getItem('fullName') || email.split('@')[0]);
          localStorage.setItem('userType', role);
          localStorage.setItem('faceEnrolled', String(Boolean(user.faceEnrolled)));
          localStorage.setItem('voiceEnrolled', String(Boolean(user.voiceEnrolled)));

          if (role === 'teacher') {
            navigate('/dashboard');
          } else {
            navigate('/biometric-setup');
          }
        } else {
          alert('Verification succeeded but no token returned');
        }
      } else {
        navigate('/reset-password', { state: { email, otp: code } });
      }
    } catch (err) {
      console.error(err);
      alert('Server error');
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-600 via-violet-600 to-purple-700 flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="p-8">
          <Link to="/register" className="inline-flex items-center gap-2 text-zinc-500 hover:text-indigo-600 transition-colors mb-6">
            <ArrowLeft size={18} />
            <span className="text-sm font-medium">Back</span>
          </Link>

          <div className="text-center mb-8">
            <div className="w-16 h-16 bg-indigo-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <ShieldCheck className="text-indigo-600" size={32} />
            </div>
            <h1 className="text-3xl font-bold text-zinc-900 mb-2">Verify OTP</h1>
            <p className="text-zinc-500">
              We've sent a 6-digit code to <span className="text-zinc-900 font-medium">{email}</span>
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-8">
            <div className="flex justify-center gap-2.5">
              {otp.map((digit, index) => (
                <input
                  key={index}
                  ref={(el) => {
                    inputRefs.current[index] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  maxLength={1}
                  value={digit}
                  onChange={(e) => handleChange(index, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(index, e)}
                  className="w-11 h-14 text-center text-xl font-bold bg-zinc-50 border-2 border-zinc-200 rounded-xl focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 outline-none transition-all"
                />
              ))}
            </div>

            <button
              type="submit"
              disabled={otp.some((digit) => !digit)}
              className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-3.5 rounded-xl shadow-lg shadow-indigo-500/30 transition-all"
            >
              Verify Code
            </button>
          </form>
        </div>
      </motion.div>
    </div>
  );
}

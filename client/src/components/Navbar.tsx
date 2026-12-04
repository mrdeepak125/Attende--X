import React from 'react';
import { useNavigate } from 'react-router-dom';
import { User, LogOut, ShieldCheck, ScanFace } from 'lucide-react';

interface NavbarProps {
  userType?: string;
  onLogout: () => void;
}

export default function Navbar({ userType, onLogout }: NavbarProps) {
  const navigate = useNavigate();
  const fullName = localStorage.getItem('fullName') || localStorage.getItem('userName') || '';
  const faceEnrolled = localStorage.getItem('faceEnrolled') === 'true';
  const voiceEnrolled = localStorage.getItem('voiceEnrolled') === 'true';
  const enrolled = faceEnrolled && voiceEnrolled;

  return (
    <nav className="fixed top-0 left-0 right-0 h-16 bg-white/85 backdrop-blur-md border-b border-zinc-200 z-50 flex items-center justify-between px-6">
      <div
        onClick={() => navigate(userType === 'teacher' ? '/dashboard' : '/join-room')}
        className="flex items-center gap-2.5 cursor-pointer"
      >
        <div className="w-9 h-9 bg-gradient-to-br from-indigo-600 to-violet-600 rounded-xl flex items-center justify-center shadow-sm">
          <ShieldCheck className="text-white" size={20} />
        </div>
        <div>
          <span className="text-lg font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-600 to-violet-600 block leading-tight">
            Attende-X
          </span>
          <span className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider block -mt-0.5">
            AI Biometric Guard
          </span>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate('/biometric-setup')}
          className={`hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-all border ${
            enrolled
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
              : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
          }`}
          title="Scan or update Face & Voice biometrics"
        >
          <ScanFace size={15} />
          {enrolled ? 'Face & Voice Enrolled' : 'Setup Biometrics'}
        </button>

        {userType && (
          <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-100 rounded-full">
            <User size={15} className="text-zinc-600" />
            <span className="text-xs sm:text-sm font-medium text-zinc-700 max-w-[140px] truncate">
              {fullName ? `${fullName} (${userType})` : userType}
            </span>
          </div>
        )}
        <button
          onClick={onLogout}
          className="p-2 hover:bg-red-50 rounded-full transition-colors text-zinc-600 hover:text-red-600"
          title="Logout"
        >
          <LogOut size={19} />
        </button>
      </div>
    </nav>
  );
}

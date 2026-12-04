import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import {
  Users,
  BookOpen,
  ShieldAlert,
  BarChart3,
  Plus,
  ChevronRight,
  X,
  Clock,
  Hash,
  Download,
  RefreshCw,
  CheckCircle2,
} from 'lucide-react';
import Navbar from '../components/Navbar';
import { motion, AnimatePresence } from 'motion/react';

interface ClassItem {
  _id?: string;
  roomCode: string;
  className: string;
  teacherEmail: string;
  maxStudents: number;
  duration: number;
  studentsPresent: number;
  blockedCount: number;
  totalChecks: number;
  createdAt: string;
}

interface AttendanceLogItem {
  _id: string;
  roomCode: string;
  username: string;
  fullName: string;
  checkType: string;
  faceStatus: string;
  faceConfidence: number;
  voiceStatus: string;
  voiceConfidence: number;
  finalStatus: string;
  reason: string;
  time: string;
}

export default function TeacherDashboard() {
  const navigate = useNavigate();
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [roomCode, setRoomCode] = useState('');
  const [formData, setFormData] = useState({
    className: '',
    studentsCount: '50',
    duration: '60',
  });
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [logs, setLogs] = useState<AttendanceLogItem[]>([]);
  const [selectedRoom, setSelectedRoom] = useState<string>('ALL');
  const [loadingData, setLoadingData] = useState(false);

  const userEmail = localStorage.getItem('userName') || '';
  const fullName = localStorage.getItem('fullName') || userEmail || 'Teacher';
  const VIDEO_URL = import.meta.env.VITE_VIDEO_URL || 'http://localhost:7000';

  const fetchDashboardData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [clsRes, attRes] = await Promise.all([
        fetch(`${VIDEO_URL}/api/classes`),
        fetch(selectedRoom === 'ALL' ? `${VIDEO_URL}/api/attendance-all` : `${VIDEO_URL}/api/attendance/${selectedRoom}`),
      ]);
      if (clsRes.ok) {
        const clsData = await clsRes.json();
        setClasses(clsData.classes || []);
      }
      if (attRes.ok) {
        const attData = await attRes.json();
        setLogs(attData.logs || []);
      }
    } catch (err) {
      console.error('Dashboard fetch error:', err);
    } finally {
      setLoadingData(false);
    }
  }, [VIDEO_URL, selectedRoom]);

  useEffect(() => {
    fetchDashboardData();
    const sock = io(VIDEO_URL);
    sock.on('global-teacher-update', () => fetchDashboardData());
    sock.on('global-security-alert', () => fetchDashboardData());
    return () => {
      sock.disconnect();
    };
  }, [fetchDashboardData, VIDEO_URL]);

  useEffect(() => {
    if (isCreateModalOpen) {
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
      let code = '';
      for (let i = 0; i < 4; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
      setRoomCode(code);
    }
  }, [isCreateModalOpen]);

  const handleLogout = () => {
    localStorage.clear();
    sessionStorage.clear();
    navigate('/login');
  };

  const handleStartClass = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await fetch(`${VIDEO_URL}/api/classes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomCode,
          className: formData.className,
          teacherEmail: userEmail,
          teacherName: fullName,
          maxStudents: Number(formData.studentsCount) || 50,
          duration: Number(formData.duration) || 60,
        }),
      });
    } catch (err) {
      console.error('Create class error:', err);
    }

    localStorage.setItem('currentRoomCode', roomCode);
    localStorage.setItem('currentClassName', formData.className);
    navigate('/meeting');
  };

  const handleOpenClass = (cls: ClassItem) => {
    localStorage.setItem('currentRoomCode', cls.roomCode);
    localStorage.setItem('currentClassName', cls.className);
    navigate('/meeting');
  };

  const presentCount = logs.filter((l) => l.finalStatus === 'present').length;
  const blockedAlerts = logs.filter((l) => l.finalStatus !== 'present');
  const integrityPct = logs.length > 0 ? Math.round((presentCount / logs.length) * 100) : 100;

  const stats = [
    { label: 'Created Classes', value: String(classes.length), icon: BookOpen, color: 'text-indigo-600', bg: 'bg-indigo-50' },
    { label: 'Verified Checks', value: String(presentCount), icon: Users, color: 'text-emerald-600', bg: 'bg-emerald-50' },
    { label: 'Blocked / Mismatches', value: String(blockedAlerts.length), icon: ShieldAlert, color: 'text-red-600', bg: 'bg-red-50' },
    { label: 'Biometric Integrity', value: `${integrityPct}%`, icon: BarChart3, color: 'text-violet-600', bg: 'bg-violet-50' },
  ];

  return (
    <div className="min-h-screen bg-zinc-50 pt-16">
      <Navbar userType="teacher" onLogout={handleLogout} />

      <main className="max-w-7xl mx-auto px-6 py-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-bold text-zinc-900">Welcome back, {fullName}!</h1>
            <p className="text-zinc-500 text-sm">Real-time Face + Voice AI verification & proxy monitoring</p>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={fetchDashboardData}
              className="flex items-center gap-2 bg-white border border-zinc-200 hover:bg-zinc-50 text-zinc-700 px-4 py-2.5 rounded-xl font-semibold text-sm"
            >
              <RefreshCw size={16} className={loadingData ? 'animate-spin' : ''} /> Refresh
            </button>
            <a
              href={`${VIDEO_URL}/api/attendance/${selectedRoom}/export`}
              className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl font-semibold text-sm"
            >
              <Download size={16} /> Export CSV
            </a>
            <button
              onClick={() => setIsCreateModalOpen(true)}
              className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl font-semibold transition-all shadow-lg shadow-indigo-600/20 text-sm"
            >
              <Plus size={18} /> Create New Class
            </button>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-8">
          {stats.map((stat, i) => (
            <div key={i} className="bg-white p-5 rounded-2xl border border-zinc-200 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className={`p-3 rounded-xl ${stat.bg} ${stat.color}`}>
                  <stat.icon size={22} />
                </div>
              </div>
              <p className="text-zinc-500 text-xs font-semibold uppercase tracking-wider">{stat.label}</p>
              <p className="text-2xl font-bold text-zinc-900 mt-0.5">{stat.value}</p>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
          {/* Active & Recent Classes */}
          <div className="lg:col-span-2 bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
            <div className="p-5 border-b border-zinc-100 flex items-center justify-between">
              <h3 className="font-bold text-zinc-900">Your Classes</h3>
              <span className="text-xs text-zinc-400">Click a class to rejoin live room</span>
            </div>
            <div className="divide-y divide-zinc-100 max-h-80 overflow-y-auto">
              {classes.length === 0 ? (
                <div className="p-8 text-center text-zinc-500 text-sm">
                  No classes created yet. Click <strong>"Create New Class"</strong> to generate a Room Code.
                </div>
              ) : (
                classes.map((cls) => (
                  <div
                    key={cls.roomCode}
                    onClick={() => handleOpenClass(cls)}
                    className="p-5 flex items-center justify-between hover:bg-zinc-50 transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 bg-indigo-50 rounded-xl flex items-center justify-center text-indigo-600 font-mono font-bold text-sm">
                        {cls.roomCode}
                      </div>
                      <div>
                        <h4 className="font-bold text-zinc-900">{cls.className}</h4>
                        <p className="text-xs text-zinc-500">
                          Present: {cls.studentsPresent} • Blocked Attempts: {cls.blockedCount} • {cls.duration} min
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <a
                        href={`${VIDEO_URL}/api/attendance/${cls.roomCode}/export`}
                        onClick={(e) => e.stopPropagation()}
                        className="px-3 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-semibold"
                      >
                        CSV
                      </a>
                      <ChevronRight size={18} className="text-zinc-300 group-hover:text-indigo-600" />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Live Security / Proxy Alerts */}
          <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
            <div className="p-5 border-b border-zinc-100 flex items-center justify-between">
              <h3 className="font-bold text-zinc-900 flex items-center gap-2">
                <ShieldAlert size={18} className="text-red-500" />
                Live Proxy & Security Alerts
              </h3>
            </div>
            <div className="p-4 space-y-3 max-h-80 overflow-y-auto">
              {blockedAlerts.length === 0 ? (
                <div className="p-6 text-center text-zinc-400 text-xs">
                  <CheckCircle2 className="mx-auto mb-2 text-emerald-500" size={24} />
                  No unauthorized entry or face mismatch alerts.
                </div>
              ) : (
                blockedAlerts.slice(0, 12).map((a) => (
                  <div key={a._id} className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs space-y-1">
                    <div className="flex justify-between font-bold text-red-900">
                      <span>{a.fullName || a.username}</span>
                      <span className="font-mono">Room {a.roomCode}</span>
                    </div>
                    <p className="text-red-700">{a.reason}</p>
                    <p className="text-[10px] text-red-500">{new Date(a.time).toLocaleString()}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Biometric Attendance Log Table */}
        <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="font-bold text-zinc-900">AI Biometric Attendance Logs</h3>
            <select
              value={selectedRoom}
              onChange={(e) => setSelectedRoom(e.target.value)}
              className="px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-semibold text-zinc-700"
            >
              <option value="ALL">All Rooms</option>
              {classes.map((c) => (
                <option key={c.roomCode} value={c.roomCode}>
                  {c.roomCode} — {c.className}
                </option>
              ))}
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-50 text-zinc-500 uppercase font-bold border-b border-zinc-200">
                <tr>
                  <th className="px-5 py-3">Student</th>
                  <th className="px-4 py-3">Room</th>
                  <th className="px-4 py-3">Check Type</th>
                  <th className="px-4 py-3">Face Match</th>
                  <th className="px-4 py-3">Voice Match</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Details</th>
                  <th className="px-4 py-3">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-5 py-8 text-center text-zinc-400">
                      No biometric verification logs yet.
                    </td>
                  </tr>
                ) : (
                  logs.slice(0, 40).map((log) => (
                    <tr key={log._id} className="hover:bg-zinc-50">
                      <td className="px-5 py-3 font-semibold text-zinc-900">
                        {log.fullName || log.username}
                        <span className="block text-[10px] text-zinc-400 font-normal">{log.username}</span>
                      </td>
                      <td className="px-4 py-3 font-mono font-bold text-indigo-600">{log.roomCode || 'GENERAL'}</td>
                      <td className="px-4 py-3 capitalize">{log.checkType || 'periodic'}</td>
                      <td className="px-4 py-3 font-semibold">
                        {log.faceConfidence ? `${log.faceConfidence}%` : log.faceStatus}
                      </td>
                      <td className="px-4 py-3 font-semibold">
                        {log.voiceConfidence ? `${log.voiceConfidence}%` : log.voiceStatus || 'N/A'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2.5 py-1 rounded-full font-bold uppercase text-[10px] ${
                            log.finalStatus === 'present'
                              ? 'bg-emerald-50 text-emerald-700'
                              : log.finalStatus === 'blocked' || log.finalStatus === 'kicked'
                              ? 'bg-red-100 text-red-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {log.finalStatus || 'absent'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-zinc-600 max-w-xs truncate">{log.reason || '-'}</td>
                      <td className="px-4 py-3 text-zinc-500 whitespace-nowrap">
                        {new Date(log.time).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>

      {/* Create Room Modal */}
      <AnimatePresence>
        {isCreateModalOpen && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsCreateModalOpen(false)}
              className="absolute inset-0 bg-zinc-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl overflow-hidden"
            >
              <div className="p-8">
                <div className="flex items-center justify-between mb-6">
                  <h2 className="text-2xl font-bold text-zinc-900">Create New Class</h2>
                  <button
                    onClick={() => setIsCreateModalOpen(false)}
                    className="p-2 hover:bg-zinc-100 rounded-full transition-colors"
                  >
                    <X size={20} className="text-zinc-400" />
                  </button>
                </div>

                <form onSubmit={handleStartClass} className="space-y-5">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-zinc-500 uppercase tracking-wider ml-1">Class Name</label>
                    <div className="relative">
                      <BookOpen className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
                      <input
                        required
                        type="text"
                        placeholder="e.g. Artificial Intelligence Lab"
                        className="w-full pl-10 pr-4 py-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                        value={formData.className}
                        onChange={(e) => setFormData({ ...formData, className: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-zinc-500 uppercase tracking-wider ml-1">Max Students</label>
                      <div className="relative">
                        <Users className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
                        <input
                          required
                          type="number"
                          className="w-full pl-10 pr-4 py-3 bg-zinc-50 border border-zinc-200 rounded-xl"
                          value={formData.studentsCount}
                          onChange={(e) => setFormData({ ...formData, studentsCount: e.target.value })}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-zinc-500 uppercase tracking-wider ml-1">Duration (Min)</label>
                      <div className="relative">
                        <Clock className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
                        <input
                          required
                          type="number"
                          className="w-full pl-10 pr-4 py-3 bg-zinc-50 border border-zinc-200 rounded-xl"
                          value={formData.duration}
                          onChange={(e) => setFormData({ ...formData, duration: e.target.value })}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-zinc-500 uppercase tracking-wider ml-1">
                      Room Code (Share with verified students)
                    </label>
                    <div className="relative">
                      <Hash className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
                      <input
                        readOnly
                        type="text"
                        className="w-full pl-10 pr-4 py-3 bg-zinc-100 border border-zinc-200 rounded-xl text-zinc-900 font-mono font-bold tracking-widest"
                        value={roomCode}
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-4 rounded-xl shadow-lg shadow-indigo-500/30 transition-all flex items-center justify-center gap-2"
                  >
                    Start Online Class <ChevronRight size={20} />
                  </button>
                </form>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

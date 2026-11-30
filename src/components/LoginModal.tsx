import React, { useEffect, useState } from 'react';
import { Lock, Mail, LogIn, X, ShieldCheck, Briefcase, UserCheck, GraduationCap, Users, Eye, EyeOff } from 'lucide-react';
import { AdminCredential, Student, TeacherStaff } from '../types';
import { isFirebaseConfigured } from '../services/dataService';
import {
  AuthSession,
  loginAsAdmin,
  loginAsExecutive,
  loginAsStaff,
  loginAsStudentOrParent,
  loginWithEmail,
  loginWithGoogle,
} from '../services/authService';

interface Props {
  open: boolean;
  blocking?: boolean;
  initialCode?: string;
  staff: TeacherStaff[];
  students: Student[];
  adminCredential: AdminCredential | null;
  onClose: () => void;
  onSuccess: (session: AuthSession) => void;
}

type LoginTab = 'admin' | 'executive' | 'staff' | 'student_parent';

export const LoginModal: React.FC<Props> = ({
  open,
  blocking = false,
  initialCode = '',
  staff,
  students,
  adminCredential,
  onClose,
  onSuccess,
}) => {
  const [loginTab, setLoginTab] = useState<LoginTab>(initialCode ? 'student_parent' : 'admin');
  const [username, setUsername] = useState(initialCode || 'admin');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [familyRole, setFamilyRole] = useState<'student' | 'parent'>('parent');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [failedCount, setFailedCount] = useState(0);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!lockedUntil) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      if (t >= lockedUntil) {
        setLockedUntil(0);
        setFailedCount(0);
      }
    }, 500);
    return () => clearInterval(id);
  }, [lockedUntil]);

  useEffect(() => {
    if (!open) return;
    if (initialCode) {
      setLoginTab('student_parent');
      setUsername(initialCode);
    } else if (loginTab === 'admin') {
      setUsername('admin');
    } else if (loginTab === 'executive') {
      setUsername('Boss');
    } else {
      setUsername('');
    }
    setPassword('');
    setShowPassword(false);
    setError('');
  }, [open, initialCode]);

  useEffect(() => {
    if (!open || blocking) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, blocking, onClose]);

  if (!open) return null;

  const handleTabChange = (next: LoginTab) => {
    setLoginTab(next);
    setError('');
    setPassword('');
    setShowPassword(false);
    if (next === 'admin') setUsername('admin');
    else if (next === 'executive') setUsername('Boss');
    else if (next === 'student_parent') setUsername(initialCode || '');
    else setUsername('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockedUntil > Date.now()) {
      const remainSec = Math.ceil((lockedUntil - Date.now()) / 1000);
      setError(`พยายามเข้าสู่ระบบผิดพลาดหลายครั้ง กรุณารอ ${remainSec} วินาที`);
      return;
    }
    setError('');
    setLoading(true);
    try {
      let session: AuthSession;
      if (loginTab === 'admin') {
        session = await loginAsAdmin(username, password, adminCredential);
      } else if (loginTab === 'executive') {
        session = await loginAsExecutive(username, password);
      } else if (loginTab === 'staff') {
        // Support school PBKDF2 password first, then Firebase Email/Password if configured
        const matchedLocal = staff.find(
          (s) =>
            s.email.toLowerCase() === username.trim().toLowerCase() ||
            s.id.toLowerCase() === username.trim().toLowerCase()
        );
        if (matchedLocal?.passwordHash && matchedLocal?.passwordSalt) {
          session = await loginAsStaff(username, password, staff);
        } else if (isFirebaseConfigured && username.includes('@')) {
          try {
            session = await loginWithEmail(username, password, staff);
          } catch {
            session = await loginAsStaff(username, password, staff);
          }
        } else {
          session = await loginAsStaff(username, password, staff);
        }
      } else {
        session = await loginAsStudentOrParent(familyRole, username, password, students);
      }
      setFailedCount(0);
      setLockedUntil(0);
      onSuccess(session);
      if (!blocking) onClose();
    } catch (err) {
      const nextFailures = failedCount + 1;
      setFailedCount(nextFailures);
      if (nextFailures >= 5) {
        const until = Date.now() + 30_000;
        setLockedUntil(until);
        setNowMs(Date.now());
        setError('กรอกรหัสผ่านผิดเกิน 5 ครั้ง ระบบพักการเข้าสู่ระบบ 30 วินาที');
      } else {
        setError(err instanceof Error ? err.message : 'เข้าสู่ระบบไม่สำเร็จ');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setError('');
    setLoading(true);
    try {
      const session = await loginWithGoogle(staff);
      onSuccess(session);
      if (!blocking) onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถเข้าสู่ระบบด้วย Google ได้');
    } finally {
      setLoading(false);
    }
  };

  const containerClass = blocking
    ? 'min-h-screen flex items-center justify-center p-4'
    : 'fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4';

  return (
    <div
      className={containerClass}
      role="dialog"
      aria-modal="true"
      aria-labelledby="login-modal-title"
    >
      <div className="w-full max-w-md rounded-3xl clay-modal p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#92C2C2] to-[#4A7C82] flex items-center justify-center shadow-md shrink-0">
              <GraduationCap className="w-6 h-6 text-[#1E2E3E]" />
            </div>
            <div>
              <h1 id="login-modal-title" className="text-lg font-bold flex items-center gap-1.5">
                <ShieldCheck className="w-5 h-5 text-[#22D3EE]" /> เข้าสู่ระบบ PTN-Student-Care
              </h1>
              <p className="text-xs opacity-75 mt-0.5">
                โรงเรียนเปรมติณสูลานนท์ · ยืนยันตัวตนตามมาตรฐาน PDPA
              </p>
            </div>
          </div>
          {!blocking && (
            <button
              type="button"
              onClick={onClose}
              className="clay-btn-soft p-1.5"
              aria-label="ปิดหน้าต่างเข้าสู่ระบบ"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* 4-Mode Account Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5" role="tablist" aria-label="ประเภทผู้ใช้งาน">
          <button
            type="button"
            role="tab"
            aria-selected={loginTab === 'admin'}
            onClick={() => handleTabChange('admin')}
            className={`py-2 px-2 rounded-full text-xs font-bold whitespace-nowrap transition inline-flex items-center justify-center gap-1 ${
              loginTab === 'admin' ? 'clay-btn-primary' : 'clay-btn-soft'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" /> Admin
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={loginTab === 'executive'}
            onClick={() => handleTabChange('executive')}
            className={`py-2 px-2 rounded-full text-xs font-bold whitespace-nowrap transition inline-flex items-center justify-center gap-1 ${
              loginTab === 'executive' ? 'clay-btn-primary' : 'clay-btn-soft'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5 shrink-0" /> ผู้บริหาร
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={loginTab === 'staff'}
            onClick={() => handleTabChange('staff')}
            className={`py-2 px-2 rounded-full text-xs font-bold whitespace-nowrap transition inline-flex items-center justify-center gap-1 ${
              loginTab === 'staff' ? 'clay-btn-primary' : 'clay-btn-soft'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5 shrink-0" /> ครู/บุคลากร
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={loginTab === 'student_parent'}
            onClick={() => handleTabChange('student_parent')}
            className={`py-2 px-2 rounded-full text-xs font-bold whitespace-nowrap transition inline-flex items-center justify-center gap-1 ${
              loginTab === 'student_parent' ? 'clay-btn-primary' : 'clay-btn-soft'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" /> นร./ผปค.
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {loginTab === 'student_parent' && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setFamilyRole('parent')}
                className={`py-1.5 rounded-full text-xs font-semibold transition ${
                  familyRole === 'parent' ? 'clay-btn-primary' : 'clay-btn-soft'
                }`}
              >
                ผู้ปกครอง
              </button>
              <button
                type="button"
                onClick={() => setFamilyRole('student')}
                className={`py-1.5 rounded-full text-xs font-semibold transition ${
                  familyRole === 'student' ? 'clay-btn-primary' : 'clay-btn-soft'
                }`}
              >
                นักเรียน
              </button>
            </div>
          )}

          <div>
            <label htmlFor="login-username" className="block text-xs font-semibold mb-1">
              {loginTab === 'admin'
                ? 'ชื่อผู้ใช้ Admin'
                : loginTab === 'executive'
                ? 'ชื่อผู้ใช้ผู้บริหาร'
                : loginTab === 'staff'
                ? 'อีเมลโรงเรียน หรือ รหัสบัญชีบุคลากร'
                : 'เลขประจำตัวนักเรียน'}
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 opacity-60 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="login-username"
                name="username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={
                  loginTab === 'admin'
                    ? 'admin'
                    : loginTab === 'executive'
                    ? 'Boss'
                    : loginTab === 'staff'
                    ? 'เช่น teacher1@ptn.ac.th'
                    : 'กรอกเลขประจำตัวนักเรียน'
                }
                className="clay-input w-full pl-10 pr-3 py-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-semibold mb-1">
              รหัสผ่าน
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 opacity-60 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  loginTab === 'executive' ? 'กรอกรหัสผ่านผู้บริหาร' : 'กรอกรหัสผ่านที่ Admin กำหนด'
                }
                className="clay-input w-full pl-10 pr-10 py-2.5 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                aria-pressed={showPassword}
                title={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg opacity-70 hover:opacity-100 transition"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <p className="text-xs text-rose-400 font-semibold bg-rose-500/15 border border-rose-400/30 rounded-xl px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || lockedUntil > nowMs}
            className="clay-btn-primary w-full py-2.5 text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <LogIn className="w-4 h-4" />{' '}
            {lockedUntil > nowMs
              ? `รออีก ${Math.ceil((lockedUntil - nowMs) / 1000)} วินาที`
              : loading
              ? 'กำลังตรวจสอบสิทธิ์...'
              : 'เข้าสู่ระบบ'}
          </button>
        </form>

        {loginTab === 'staff' && isFirebaseConfigured && (
          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleLogin}
            className="clay-btn-soft w-full py-2.5 text-xs font-bold"
          >
            เข้าสู่ระบบด้วย Google Workspace (@ptn.ac.th)
          </button>
        )}

        <div className="pt-3 border-t border-white/15 text-[11px] opacity-75 space-y-1 text-center">
          <div>
            {loginTab === 'admin'
              ? 'เฉพาะผู้ดูแลระบบ (Admin) · สามารถเปลี่ยนรหัสผ่านและกำหนดรหัสผ่านให้ผู้ใช้ทุกคนได้'
              : loginTab === 'executive'
              ? 'สำหรับผู้บริหารสถานศึกษา · ดูภาพรวม อนุมัติแผน และติดตามความคืบหน้าระดับโรงเรียน'
              : 'รหัสผ่านสำหรับครู นักเรียน และผู้ปกครอง กำหนดโดยผู้ดูแลระบบ (Admin) เท่านั้น'}
          </div>
          <div className="font-bold text-[#92C2C2]">Dev By Kru.gorthailand</div>
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  ClipboardList,
  Upload,
  ShieldCheck,
  Sliders,
  TrendingUp,
  CheckSquare,
  Heart,
  MessageCircle,
  GraduationCap,
  Type,
  Database,
  UserCog,
  Building2,
  DatabaseBackup,
  MapPin,
  ArrowRightLeft,
  Bell,
  LogOut,
  Sun,
  Moon,
  BookOpen,
} from 'lucide-react';
import {
  AdminCredential,
  AuditLog,
  ImportSummary,
  RiskConfig,
  Role,
  SchoolProfile,
  Student,
  TeacherStaff,
} from './types';
import { buildInitialRoomUpdates, buildRealSeedStudents } from './data/seedLoader';
import {
  initLineLiff,
  isFirebaseConfigured,
  loadAdminCredential,
  loadEthicsAccepted,
  loadLocalAuditLogs,
  loadLocalConfig,
  loadLocalRoomUpdates,
  loadLocalSchoolProfile,
  loadLocalStaff,
  loadLocalStudents,
  saveAdminCredential,
  saveEthicsAccepted,
  saveLocalAuditLogs,
  saveLocalConfig,
  saveLocalRoomUpdates,
  saveLocalSchoolProfile,
  saveLocalStaff,
  saveLocalStudents,
} from './services/dataService';
import { AuthSession, logoutFirebase, subscribeFirebaseAuth } from './services/authService';
import { generateSalt, hashPassword } from './utils/passwordCrypto';
import { StudentPasswordImportEntry } from './utils/excelParser';
import { createSupportPlan, getEffectiveRisk, getGraduationCriteria, PATHWAYS_SHORT } from './utils/riskEngine';
import {
  loadFirestoreAppData,
  seedAllDataToFirestore,
  syncAuditLogToFirestore,
  syncStudentToFirestore,
} from './lib/firebase';
import { TeacherView, StudentSheetTab } from './components/TeacherView';
import { AdminView } from './components/AdminView';
import { StudentView } from './components/StudentView';
import { ParentView } from './components/ParentView';
import { SysAdminView } from './components/SysAdminView';
import { StudentDetailModal } from './components/StudentDetailModal';
import { AdminStudentTimelineSheet } from './components/AdminStudentTimelineSheet';
import { EthicsProtocolModal } from './components/EthicsProtocolModal';
import { FaceCaptureModal } from './components/FaceCaptureModal';
import { LoginModal } from './components/LoginModal';
import { UserGuideModal } from './components/UserGuideModal';
import {
  ClaySwitch,
  ClayToastContainer,
  ConfirmDialog,
  ConfirmDialogState,
  ToastMessage,
} from './components/ui/ClayPrimitives';

const ROLE_LABELS: Record<Role, string> = {
  sysadmin: 'แอดมินระบบ',
  admin: 'ผู้บริหาร',
  teacher: 'ครูที่ปรึกษา',
  student: 'นักเรียน',
  parent: 'ผู้ปกครอง',
};

const ROLE_TABS: Record<Role, { label: string; icon: React.ReactNode }[]> = {
  sysadmin: [
    { label: 'จัดการครู/เคส', icon: <UserCog className="w-4 h-4" /> },
    { label: 'ข้อมูลโรงเรียน', icon: <Building2 className="w-4 h-4" /> },
    { label: 'สำรองข้อมูล', icon: <DatabaseBackup className="w-4 h-4" /> },
  ],
  admin: [
    { label: 'ภาพรวม', icon: <LayoutDashboard className="w-4 h-4" /> },
    { label: 'อนุมัติ', icon: <CheckSquare className="w-4 h-4" /> },
    { label: 'ความคืบหน้า', icon: <TrendingUp className="w-4 h-4" /> },
    { label: 'ตั้งค่า', icon: <Sliders className="w-4 h-4" /> },
    { label: 'บันทึก PDPA', icon: <ShieldCheck className="w-4 h-4" /> },
    { label: 'โอนย้ายครู', icon: <ArrowRightLeft className="w-4 h-4" /> },
  ],
  teacher: [
    { label: 'ห้องของฉัน', icon: <Users className="w-4 h-4" /> },
    { label: 'ติดตามแผน', icon: <ClipboardList className="w-4 h-4" /> },
    { label: 'นำเข้าข้อมูล', icon: <Upload className="w-4 h-4" /> },
    { label: 'แผนที่กลุ่มเสี่ยง', icon: <MapPin className="w-4 h-4" /> },
  ],
  student: [{ label: 'ก้าวต่อไปของฉัน', icon: <Heart className="w-4 h-4" /> }],
  parent: [{ label: 'ข้อความจากโรงเรียน', icon: <MessageCircle className="w-4 h-4" /> }],
};

function stripDangerousKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripDangerousKeys);
  }
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      clean[k] = stripDangerousKeys(v);
    }
    return clean;
  }
  return value;
}

function isSafePhotoUrl(url: unknown): boolean {
  if (url === undefined || url === '') return true;
  if (typeof url !== 'string') return false;
  return (
    /^https:\/\/firebasestorage\.googleapis\.com\//.test(url) ||
    /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(url)
  );
}

function isValidStudentLike(obj: unknown): obj is Student {
  if (!obj || typeof obj !== 'object') return false;
  const s = obj as Record<string, unknown>;
  return (
    typeof s.id === 'string' &&
    typeof s.code === 'string' &&
    /^[A-Za-z0-9_-]{3,32}$/.test(s.code) &&
    typeof s.name === 'string' &&
    typeof s.room === 'string' &&
    typeof s.attendancePct === 'number' &&
    Number.isFinite(s.attendancePct) &&
    typeof s.creditsEarned === 'number' &&
    Number.isFinite(s.creditsEarned) &&
    typeof s.creditsRequired === 'number' &&
    Number.isFinite(s.creditsRequired) &&
    isSafePhotoUrl(s.studentPhotoUrl) &&
    isSafePhotoUrl(s.homePhotoUrl) &&
    Array.isArray(s.plans) &&
    Array.isArray(s.screening7)
  );
}

function isValidStaffLike(obj: unknown): obj is TeacherStaff {
  if (!obj || typeof obj !== 'object') return false;
  const st = obj as Record<string, unknown>;
  return (
    typeof st.id === 'string' &&
    typeof st.name === 'string' &&
    typeof st.staffRole === 'string' &&
    Array.isArray(st.rooms)
  );
}

export function App() {
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [role, setRole] = useState<Role>('sysadmin');
  const [tab, setTab] = useState(0);
  const [bigText, setBigText] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('ptn_care_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [demoMode, setDemoMode] = useState(!isFirebaseConfigured);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmDialogState | null>(null);
  const [selectedStudentTab, setSelectedStudentTab] = useState<StudentSheetTab>('graduation');

  const [notifications, setNotifications] = useState<{ id: number; text: string; time: string; read: boolean }[]>([
    { id: 1, text: 'ยินดีต้อนรับสู่ PTN-Student-Care v3.0', time: 'เมื่อสักครู่', read: false },
  ]);

  const showToast = (text: string, variant: ToastMessage['variant'] = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, text, variant }]);
    if (notificationsEnabled && variant !== 'info') {
      setNotifications((prev) => [
        { id, text, time: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }), read: false },
        ...prev.slice(0, 14),
      ]);
    }
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  };

  const requestConfirm = (dialog: Omit<ConfirmDialogState, 'open'>) => {
    setConfirmState({ ...dialog, open: true });
  };

  const [students, setStudents] = useState<Student[]>(() => loadLocalStudents() ?? buildRealSeedStudents());
  const [config, setConfig] = useState<RiskConfig>(() => loadLocalConfig());
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() => loadLocalAuditLogs());
  const [staff, setStaff] = useState<TeacherStaff[]>(() => loadLocalStaff());
  const [school, setSchool] = useState<SchoolProfile>(() => loadLocalSchoolProfile());
  const [adminCredential, setAdminCredential] = useState<AdminCredential | null>(() => loadAdminCredential());
  const [ethicsAccepted, setEthicsAccepted] = useState<boolean>(() => loadEthicsAccepted());
  const [roomUpdates, setRoomUpdates] = useState<Record<string, number>>(() => {
    const cached = loadLocalRoomUpdates();
    return Object.keys(cached).length > 0 ? cached : buildInitialRoomUpdates(students);
  });

  const [activeStaffId, setActiveStaffId] = useState<string>('');
  const [activeStudentCode, setActiveStudentCode] = useState<string>(() => students[0]?.code || '');
  const [activeParentChildCode, setActiveParentChildCode] = useState<string>(() => students[0]?.code || '');
  const [deepLinkCode, setDeepLinkCode] = useState<string>('');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [adminTimelineStudentId, setAdminTimelineStudentId] = useState<string | null>(null);
  const [skippedOnboardingKeys, setSkippedOnboardingKeys] = useState<Record<string, boolean>>({});
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [liffStatus, setLiffStatus] = useState<string>('');

  // LINE LIFF / URL Deep-Link prefill (ONLY prefills code — NEVER bypasses auth role!)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    if (code && /^[A-Za-z0-9_-]{3,32}$/.test(code)) {
      setDeepLinkCode(code);
    }
  }, []);

  // Restore signed Firebase Auth session securely via onAuthStateChanged (never unsigned sessionStorage)
  useEffect(() => {
    return subscribeFirebaseAuth(staff, (session) => {
      setAuthSession((prev) => prev || session);
      setRole(session.role);
      if (session.staffId) setActiveStaffId(session.staffId);
      if (session.studentCode) {
        setActiveStudentCode(session.studentCode);
        setActiveParentChildCode(session.studentCode);
      }
    });
  }, []);

  // Load Firestore data when authenticated via Firebase Auth in Live Mode
  useEffect(() => {
    if (authSession?.mode === 'firebase' && !demoMode && isFirebaseConfigured) {
      loadFirestoreAppData(authSession).then((remote) => {
        if (remote.error) {
          showToast(remote.error, 'warning');
          return;
        }
        if (remote.students?.length) setStudents(remote.students);
        if (remote.staff?.length) setStaff(remote.staff);
        if (remote.school) setSchool(remote.school);
        if (remote.config) setConfig(remote.config);
      });
    }
  }, [authSession, demoMode]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) || null,
    [students, selectedStudentId]
  );

  const adminTimelineStudent = useMemo(
    () => students.find((s) => s.id === adminTimelineStudentId) || null,
    [students, adminTimelineStudentId]
  );

  const activeStudent = useMemo(() => {
    const targetCode = authSession?.role === 'student' && authSession.studentCode
      ? authSession.studentCode
      : activeStudentCode;
    return students.find((s) => s.code === targetCode) || students[0];
  }, [students, activeStudentCode, authSession]);

  const activeParentChild = useMemo(() => {
    const targetCode = authSession?.role === 'parent' && authSession.studentCode
      ? authSession.studentCode
      : activeParentChildCode;
    return students.find((s) => s.code === targetCode) || students[0];
  }, [students, activeParentChildCode, authSession]);

  const parentChildren = useMemo(() => {
    if (authSession?.role === 'parent' && activeParentChild) {
      return [activeParentChild];
    }
    return students.slice(0, 1);
  }, [students, authSession, activeParentChild]);

  useEffect(() => {
    if (authSession?.mode === 'firebase' && !demoMode) return;
    saveLocalStudents(students, {
      stripSensitive: false,
      onError: (msg) => showToast(msg, 'warning'),
    });
  }, [students, demoMode, authSession]);

  useEffect(() => { saveLocalConfig(config, (msg) => showToast(msg, 'warning')); }, [config]);
  useEffect(() => { saveLocalAuditLogs(auditLogs); }, [auditLogs]);
  useEffect(() => { saveLocalRoomUpdates(roomUpdates); }, [roomUpdates]);
  useEffect(() => {
    if (authSession?.mode === 'firebase' && !demoMode) return;
    saveLocalStaff(staff, (msg) => showToast(msg, 'warning'));
  }, [staff, demoMode, authSession]);
  useEffect(() => { saveLocalSchoolProfile(school, (msg) => showToast(msg, 'warning')); }, [school]);
  useEffect(() => { saveAdminCredential(adminCredential); }, [adminCredential]);

  useEffect(() => {
    document.body.classList.toggle('big-text', bigText || role === 'parent');
  }, [bigText, role]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('ptn_care_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    initLineLiff().then((res) => {
      if (res.ready) {
        setLiffStatus(res.displayName ? `LINE: ${res.displayName}` : 'LINE LIFF Ready');
      }
    });
  }, []);

  const appendAudit = (action: string, actorRole: Role = role) => {
    const entry: AuditLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleTimeString('th-TH'),
      role: actorRole,
      roleLabel: ROLE_LABELS[actorRole],
      action,
    };
    setAuditLogs((prev) => [entry, ...prev]);
    if (!demoMode && authSession?.mode === 'firebase') {
      void syncAuditLogToFirestore(entry);
    }
  };

  const handleRoleSwitch = (nextRole: Role) => {
    if (authSession?.role !== 'sysadmin') return;
    if (nextRole !== 'sysadmin' && nextRole !== 'admin') return;
    setRole(nextRole);
    setTab(0);
  };

  const handleLoginSuccess = (session: AuthSession) => {
    setAuthSession(session);
    setRole(session.role);
    setTab(0);
    if (session.staffId) setActiveStaffId(session.staffId);
    else setActiveStaffId('');
    if (session.studentCode) {
      setActiveStudentCode(session.studentCode);
      setActiveParentChildCode(session.studentCode);
    }
    appendAudit(`เข้าสู่ระบบ (${session.mode}): ${session.displayName}`, session.role);
    showToast(`ยินดีต้อนรับ ${session.displayName}`);
  };

  const handleLogout = async () => {
    await logoutFirebase();
    appendAudit(`ออกจากระบบ: ${authSession?.displayName || ''}`, role);
    setAuthSession(null);
    setSelectedStudentId(null);
    setAdminTimelineStudentId(null);
    setActiveStaffId('');
    setTab(0);
    showToast('ออกจากระบบเรียบร้อยแล้ว', 'info');
  };

  const handleUpdateStudent = (updated: Student, auditAction?: string, toastMsg?: string) => {
    setStudents((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    if (!demoMode && authSession?.mode === 'firebase') {
      void syncStudentToFirestore(updated);
    }
    if (auditAction) appendAudit(auditAction);
    if (toastMsg) showToast(toastMsg);
  };

  const handleSetStudentPassword = async (
    studentId: string,
    kind: 'student' | 'parent',
    password: string
  ) => {
    const target = students.find((s) => s.id === studentId);
    if (!target) return;
    const salt = generateSalt();
    const hash = await hashPassword(password, salt);
    const updated: Student =
      kind === 'student'
        ? { ...target, studentPasswordHash: hash, studentPasswordSalt: salt }
        : { ...target, parentPasswordHash: hash, parentPasswordSalt: salt };
    handleUpdateStudent(
      updated,
      `Admin กำหนดรหัสผ่าน${kind === 'student' ? 'นักเรียน' : 'ผู้ปกครอง'} ให้ ${target.name} (${target.code})`,
      `บันทึกรหัสผ่าน${kind === 'student' ? 'นักเรียน' : 'ผู้ปกครอง'}ของ ${target.name} แล้ว`
    );
  };

  const handleBulkSetStudentPasswords = async (
    entries: StudentPasswordImportEntry[],
    onProgress?: (done: number, total: number) => void
  ): Promise<{ studentUpdated: number; parentUpdated: number; notFoundCodes: string[] }> => {
    const byCode = new Map(students.map((s) => [s.code, s]));
    const notFoundSet = new Set<string>();
    const validEntries: StudentPasswordImportEntry[] = [];

    entries.forEach((entry) => {
      if (!byCode.has(entry.code)) {
        notFoundSet.add(entry.code);
        return;
      }
      if (entry.studentPassword || entry.parentPassword) {
        validEntries.push(entry);
      }
    });

    const updatedMap = new Map<string, Student>();
    let studentUpdated = 0;
    let parentUpdated = 0;
    const total = validEntries.length;
    const CHUNK_SIZE = 10;

    for (let i = 0; i < validEntries.length; i += CHUNK_SIZE) {
      const slice = validEntries.slice(i, i + CHUNK_SIZE);
      const hashedBatch = await Promise.all(
        slice.map(async (entry) => {
          const base = updatedMap.get(entry.code) || byCode.get(entry.code)!;
          let next = { ...base };
          let stuDelta = 0;
          let parDelta = 0;

          if (entry.studentPassword) {
            const salt = generateSalt();
            const hash = await hashPassword(entry.studentPassword, salt);
            next = { ...next, studentPasswordHash: hash, studentPasswordSalt: salt };
            stuDelta = 1;
          }
          if (entry.parentPassword) {
            const salt = generateSalt();
            const hash = await hashPassword(entry.parentPassword, salt);
            next = { ...next, parentPasswordHash: hash, parentPasswordSalt: salt };
            parDelta = 1;
          }
          return { next, stuDelta, parDelta };
        })
      );

      hashedBatch.forEach(({ next, stuDelta, parDelta }) => {
        updatedMap.set(next.code, next);
        studentUpdated += stuDelta;
        parentUpdated += parDelta;
      });

      onProgress?.(Math.min(i + slice.length, total), total);
      await new Promise((r) => setTimeout(r, 0));
    }

    if (updatedMap.size > 0) {
      const updatedById = new Map(Array.from(updatedMap.values()).map((s) => [s.id, s]));
      setStudents((prev) => prev.map((s) => updatedById.get(s.id) || s));

      if (!demoMode && authSession?.mode === 'firebase') {
        updatedMap.forEach((stu) => {
          void syncStudentToFirestore(stu);
        });
      }

      appendAudit(
        `Admin กำหนดรหัสผ่านแบบกลุ่มสำเร็จ (นักเรียน ${studentUpdated} คน, ผู้ปกครอง ${parentUpdated} คน)`,
        'sysadmin'
      );
      showToast(
        `บันทึกรหัสผ่านแบบกลุ่มแล้ว: นักเรียน ${studentUpdated} คน · ผู้ปกครอง ${parentUpdated} คน`
      );
    }

    return {
      studentUpdated,
      parentUpdated,
      notFoundCodes: Array.from(notFoundSet),
    };
  };

  const handleBulkAssign = (studentIds: string[], pathwayIndex: number) => {
    let addedCount = 0;
    setStudents((prev) =>
      prev.map((s) => {
        if (!studentIds.includes(s.id)) return s;
        if (s.plans.some((p) => p.pathwayIndex === pathwayIndex)) return s;
        addedCount++;
        return { ...s, plans: [...s.plans, createSupportPlan(pathwayIndex, s.advisor)] };
      })
    );
    appendAudit(`ใส่แผนแบบกลุ่ม (${PATHWAYS_SHORT[pathwayIndex]}) ให้ ${addedCount} คน`);
    showToast(`เพิ่มแผน “${PATHWAYS_SHORT[pathwayIndex]}” ให้ ${addedCount} คนเรียบร้อยแล้ว`);
  };

  const handleTogglePlanDone = (studentId: string, planId: string, done: boolean) => {
    setStudents((prev) =>
      prev.map((s) =>
        s.id !== studentId
          ? s
          : { ...s, plans: s.plans.map((p) => (p.id === planId ? { ...p, done } : p)) }
      )
    );
    appendAudit(`อัปเดตสถานะแผนช่วยเหลือ (${done ? 'เสร็จแล้ว' : 'กำลังดำเนินการ'})`);
  };

  const handleApprovePlan = (studentId: string, planId: string, approve: boolean) => {
    setStudents((prev) =>
      prev.map((s) =>
        s.id !== studentId
          ? s
          : {
              ...s,
              plans: s.plans.map((p) =>
                p.id === planId
                  ? { ...p, approvalStatus: approve ? 'อนุมัติแล้ว' : 'ส่งกลับแก้ไข' }
                  : p
              ),
            }
      )
    );
    appendAudit(approve ? 'อนุมัติแผนเทียบโอน/ส่งต่อ' : 'ส่งกลับแก้ไขแผนเทียบโอน/ส่งต่อ', 'admin');
    showToast(approve ? 'อนุมัติแผนช่วยเหลือเรียบร้อยแล้ว' : 'ส่งกลับแผนให้ครูที่ปรึกษาแก้ไขแล้ว', approve ? 'success' : 'info');
  };

  const handleImportStudents = (nextStudents: Student[], summary: ImportSummary, sourceLabel: string) => {
    setStudents(nextStudents);
    setRoomUpdates((prev) => {
      const next = { ...prev };
      summary.rooms.forEach((r) => { next[r] = 0; });
      return next;
    });
    appendAudit(`${sourceLabel} — เพิ่ม ${summary.added} · อัปเดต ${summary.updated} · ผิดพลาด ${summary.errors.length}`);
    showToast(`นำเข้าสำเร็จ: เพิ่ม ${summary.added} · อัปเดต ${summary.updated} คน`);
  };

  const handleLoadRealSeed = () => {
    const fresh = buildRealSeedStudents();
    setStudents(fresh);
    setRoomUpdates(buildInitialRoomUpdates(fresh));
    appendAudit(`โหลดข้อมูลตัวอย่างครบ 18 ห้อง (${fresh.length} คน)`);
    showToast(`โหลดข้อมูลตัวอย่าง 18 ห้อง (${fresh.length} คน) เรียบร้อยแล้ว`);
  };

  const handleExportBackup = () => {
    const payload = { exportedAt: new Date().toISOString(), school, config, staff, students, auditLogs };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PTN-Student-Care-Backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    appendAudit('ดาวน์โหลดไฟล์สำรองข้อมูลทั้งระบบ (.json)', 'sysadmin');
  };

  const handleImportBackup = (jsonText: string) => {
    try {
      const parsed = stripDangerousKeys(JSON.parse(jsonText)) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('รูปแบบไฟล์ไม่ถูกต้อง');
      }
      if (Array.isArray(parsed.students)) {
        const validStudents = parsed.students.filter(isValidStudentLike);
        if (validStudents.length === 0 && parsed.students.length > 0) {
          throw new Error('โครงสร้างข้อมูลนักเรียนไม่ถูกต้อง');
        }
        setStudents(validStudents);
      }
      if (Array.isArray(parsed.staff)) {
        const validStaff = parsed.staff.filter(isValidStaffLike);
        if (validStaff.length > 0) setStaff(validStaff);
      }
      if (parsed.school && typeof parsed.school === 'object') {
        const sc = parsed.school as Partial<SchoolProfile>;
        if (typeof sc.schoolName === 'string') {
          setSchool({ ...school, ...sc });
        }
      }
      if (parsed.config && typeof parsed.config === 'object') {
        const cfg = parsed.config as Partial<RiskConfig>;
        if (typeof cfg.minAttendancePct === 'number') {
          setConfig({ ...config, ...cfg });
        }
      }
      appendAudit('กู้คืนข้อมูลทั้งระบบจากไฟล์สำรอง (.json)', 'sysadmin');
      showToast('กู้คืนข้อมูลจากไฟล์สำรองเรียบร้อยแล้ว');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'ไฟล์สำรองข้อมูลไม่ถูกต้อง', 'warning');
    }
  };

  const handleCreateTermSnapshot = (termLabel: string) => {
    setStudents((prev) =>
      prev.map((s) => ({
        ...s,
        cohortSnapshots: [
          ...(s.cohortSnapshots || []),
          {
            termLabel,
            risk: getEffectiveRisk(s, config),
            passedCriteria: getGraduationCriteria(s, config).passedCount,
            plansCount: s.plans.length,
          },
        ],
      }))
    );
    appendAudit(`บันทึก Longitudinal Cohort Snapshot ภาคเรียน ${termLabel}`, 'sysadmin');
    showToast(`บันทึก Snapshot ภาคเรียน ${termLabel} แล้ว`);
  };

  // Strict Authentication Gate: unauthenticated visitors see ONLY the Login Screen
  if (!authSession) {
    return (
      <>
        <LoginModal
          open={true}
          blocking={true}
          initialCode={deepLinkCode}
          staff={staff}
          students={students}
          adminCredential={adminCredential}
          onClose={() => {}}
          onSuccess={handleLoginSuccess}
        />
        <ClayToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  const currentTabs = ROLE_TABS[role];
  const canSwitchAdminViews = authSession.role === 'sysadmin';
  const lockedStaffId =
    authSession.role === 'teacher' && authSession.staffId ? authSession.staffId : undefined;

  return (
    <div className="min-h-screen flex flex-col md:flex-row p-3 sm:p-5 gap-5 pb-24 md:pb-5 max-w-[1440px] mx-auto">
      {/* Desktop / Tablet Left Sidebar */}
      <aside className="hidden md:flex flex-col w-64 shrink-0 clay-sidebar rounded-[28px] p-5 text-[#E6EEF2] justify-between">
        <div>
          <div className="flex items-center gap-3 mb-6">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#92C2C2] to-[#4A7C82] flex items-center justify-center shadow-lg shrink-0">
              <GraduationCap className="w-7 h-7 text-[#1E2E3E]" />
            </div>
            <div className="min-w-0">
              <h1 className="font-bold text-base leading-tight tracking-tight">PTN-Student-Care</h1>
              <p className="text-[11px] text-[#92C2C2] truncate">{school.schoolName}</p>
            </div>
          </div>

          {/* Role / Access Section (Admin switches sysadmin<->admin; others locked to authenticated role) */}
          <div className="mb-6">
            <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2 px-2">
              สิทธิ์ผู้ใช้งานปัจจุบัน
            </div>
            {canSwitchAdminViews ? (
              <div className="grid grid-cols-2 gap-1.5">
                {(['sysadmin', 'admin'] as Role[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => handleRoleSwitch(r)}
                    className={`px-2.5 py-2 rounded-xl text-xs font-semibold transition ${
                      role === r ? 'clay-sidebar-pill-active' : 'text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {ROLE_LABELS[r]}
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl bg-white/10 px-3 py-2.5 text-xs space-y-0.5">
                <div className="font-bold text-[#92C2C2]">{ROLE_LABELS[role]}</div>
                <div className="text-[11px] text-slate-200 truncate">{authSession.displayName}</div>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2 px-2">
              เมนูหลัก
            </div>
            {currentTabs.map((item, idx) => (
              <button
                key={item.label}
                type="button"
                onClick={() => setTab(idx)}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-full text-sm font-semibold transition ${
                  tab === idx ? 'clay-sidebar-pill-active' : 'text-slate-200/85 hover:bg-white/10'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6 pt-4 border-t border-white/10 space-y-3">
          <div className="rounded-2xl bg-white/8 p-3 text-xs space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold text-[#92C2C2]">
                <Database className="w-3.5 h-3.5" />
                {demoMode ? 'Local Mode' : 'Live Firebase'}
              </span>
              <ClaySwitch
                checked={!demoMode}
                onChange={(live) => {
                  if (live && !isFirebaseConfigured) {
                    showToast('ยังไม่ได้ตั้งค่า Firebase .env จึงใช้งาน Local Mode ต่อ', 'warning');
                    return;
                  }
                  setDemoMode(!live);
                  showToast(live ? 'สลับเป็นโหมด Live Firebase' : 'สลับเป็นโหมด Local', 'info');
                }}
              />
            </div>
            <div className="flex items-center justify-between text-slate-200">
              <span>แจ้งเตือนอัตโนมัติ</span>
              <ClaySwitch
                checked={notificationsEnabled}
                onChange={(v) => {
                  setNotificationsEnabled(v);
                  showToast(v ? 'เปิดการแจ้งเตือนแล้ว' : 'ปิดการแจ้งเตือนแล้ว', 'info');
                }}
              />
            </div>
            <div className="text-[11px] text-slate-300">
              นร. {students.length} คน · ครู {staff.filter((s) => s.active).length} คน
              {liffStatus && ` · ${liffStatus}`}
            </div>
          </div>
          <div className="text-center text-[11px] text-slate-300/80">
            Dev By <span className="font-bold text-[#92C2C2]">Kru.gorthailand</span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 flex flex-col gap-5">
        <header className="clay-hero p-5 sm:p-6 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#92C2C2] font-semibold">
              <span>{school.schoolName} {school.affiliation}</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold mt-1">
              ระบบดูแลช่วยเหลือและติดตามความพร้อมจบการศึกษา
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              ปีการศึกษา {school.academicYear} ภาคเรียนที่ {school.term} · PTN CARE · ผู้ใช้: {authSession.displayName}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canSwitchAdminViews && (
              <select
                id="mobile-admin-role"
                name="mobileAdminRole"
                aria-label="สลับมุมมอง Admin"
                value={role}
                onChange={(e) => handleRoleSwitch(e.target.value as Role)}
                className="md:hidden rounded-full bg-white/15 text-white text-xs font-semibold px-3 py-2 border border-white/20"
              >
                <option value="sysadmin" className="text-slate-900">แอดมินระบบ</option>
                <option value="admin" className="text-slate-900">ผู้บริหาร</option>
              </select>
            )}

            <span className="md:hidden rounded-full bg-white/12 px-3 py-1.5 text-[11px] font-semibold border border-white/15">
              {demoMode ? 'Local' : 'Live Firebase'}
            </span>

            <div className="rounded-full bg-white/12 px-3.5 py-1.5 border border-white/15 flex items-center gap-2">
              {theme === 'dark' ? <Moon className="w-4 h-4 text-[#F472B6]" /> : <Sun className="w-4 h-4 text-amber-300" />}
              <ClaySwitch
                checked={theme === 'light'}
                onChange={(isLight) => {
                  const next = isLight ? 'light' : 'dark';
                  setTheme(next);
                  showToast(isLight ? 'สลับเป็นธีมสว่าง (Light Mode)' : 'สลับเป็นธีมมืด (Dark Neon Mode)', 'info');
                }}
                label={theme === 'light' ? 'โหมดสว่าง' : 'โหมดมืด'}
              />
            </div>

            <div className="rounded-full bg-white/12 px-3.5 py-1.5 border border-white/15 flex items-center gap-2">
              <Type className="w-4 h-4 text-[#92C2C2]" />
              <ClaySwitch
                checked={bigText || role === 'parent'}
                onChange={(v) => {
                  setBigText(v);
                  showToast(v ? 'เปิดโหมดตัวอักษรใหญ่แล้ว' : 'ปิดโหมดตัวอักษรใหญ่แล้ว', 'info');
                }}
                label="ตัวอักษรใหญ่"
              />
            </div>

            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
                }}
                className="relative rounded-full bg-white/12 p-2 border border-white/15 hover:bg-white/20 transition"
                aria-label="ศูนย์แจ้งเตือน"
              >
                <Bell className="w-4 h-4 text-[#92C2C2]" />
                {notifications.some((n) => !n.read) && (
                  <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#2B3E50]" />
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-2xl clay-modal shadow-2xl p-3 z-50 space-y-2">
                  <div className="text-xs font-bold flex justify-between">
                    <span>ศูนย์แจ้งเตือน</span>
                    <button type="button" onClick={() => setNotifOpen(false)} className="text-[#22D3EE]">ปิด</button>
                  </div>
                  <div className="max-h-56 overflow-y-auto space-y-1.5 text-xs">
                    {notifications.map((n) => (
                      <div key={n.id} className="rounded-xl bg-white/10 p-2">
                        <div className="font-medium">{n.text}</div>
                        <div className="text-[10px] opacity-70 mt-0.5">{n.time}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* User Guide Button */}
            <button
              type="button"
              onClick={() => setGuideModalOpen(true)}
              className="clay-btn-soft px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
              title="เปิดคู่มือการใช้งานตามบทบาท"
            >
              <BookOpen className="w-3.5 h-3.5" /> คู่มือใช้งาน
            </button>

            {/* Logout Button */}
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="clay-btn-primary px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" /> ออกจากระบบ
            </button>
          </div>
        </header>

        <div className="flex-1">
          {role === 'sysadmin' && authSession.role === 'sysadmin' && (
            <SysAdminView
              tab={tab}
              staff={staff}
              school={school}
              students={students}
              adminCredential={adminCredential}
              onUpdateAdminCredential={(next) => {
                setAdminCredential(next);
                appendAudit('Admin เปลี่ยนรหัสผ่านผู้ดูแลระบบเรียบร้อยแล้ว', 'sysadmin');
                showToast('เปลี่ยนรหัสผ่าน Admin เรียบร้อยแล้ว');
              }}
              onUpdateStaff={(next, action) => {
                setStaff(next);
                appendAudit(action, 'sysadmin');
                showToast(action);
              }}
              onSetStudentPassword={handleSetStudentPassword}
              onBulkSetStudentPasswords={handleBulkSetStudentPasswords}
              onAddStudent={(code, name, room, parentPhone) => {
                if (!/^[A-Za-z0-9_-]{3,32}$/.test(code)) {
                  showToast('รหัสนักเรียนต้องเป็นตัวเลขหรือตัวอักษร 3–32 ตัว (ห้ามมีอักขระพิเศษ)', 'warning');
                  return;
                }
                if (students.some((s) => s.code === code)) {
                  showToast(`รหัสนักเรียน ${code} มีอยู่ในระบบแล้ว`, 'warning');
                  return;
                }
                const newStudent: Student = {
                  id: code,
                  no: 0,
                  code,
                  name,
                  room,
                  studentPhotoUrl: '',
                  guardians: [
                    {
                      id: `g-${code}-1`,
                      name: `ผู้ปกครองของ ${name.split(' ')[0]}`,
                      relation: 'ผู้ปกครองหลัก',
                      phone: parentPhone,
                      photoUrl: '',
                    },
                  ],
                  advisor: `ครูที่ปรึกษา ${room}`,
                  parentPhone,
                  tel4: (parentPhone.replace(/\D/g, '').slice(-4) || code.slice(-4)).padStart(4, '0'),
                  creditsEarned: 20,
                  creditsRequired: room.startsWith('ม.6/') ? 81 : room.startsWith('ม.3/') ? 77 : 41,
                  attendancePct: 95,
                  lowAttendanceSubjects: 0,
                  owedSubjects: 0,
                  activitiesPassed: 3,
                  readingWriting: 'ผ่าน',
                  hasEquitySupport: 0,
                  isTransitionGrade: room.startsWith('ม.1/') || room.startsWith('ม.4/') ? 1 : 0,
                  history: ['g', 'g', 'g'],
                  prevTermOutcome: null,
                  plans: [],
                  screening7: [0, 0, 0, 0, 0, 0, 0],
                  screening9S: '',
                  visits: [],
                  asks: [],
                  goalsDone: {},
                  parentVerified: false,
                  parentConsent: false,
                  lineMessageState: 0,
                };
                setStudents((prev) => [newStudent, ...prev]);
                appendAudit(`แอดมินเพิ่มนักเรียนใหม่: ${name} (รหัส ${code} · ${room})`, 'sysadmin');
                showToast(`เพิ่มนักเรียน ${name} เรียบร้อยแล้ว`);
              }}
              onDeleteStudent={(studentId) => {
                const target = students.find((s) => s.id === studentId);
                setStudents((prev) => prev.filter((s) => s.id !== studentId));
                appendAudit(`แอดมินลบข้อมูลนักเรียน: ${target?.name || studentId} (${target?.code || studentId})`, 'sysadmin');
                showToast(`ลบข้อมูล ${target?.name || 'นักเรียน'} เรียบร้อยแล้ว`, 'warning');
              }}
              onRequestConfirm={requestConfirm}
              onUpdateSchool={(next) => {
                setSchool(next);
                appendAudit('อัปเดตข้อมูลโรงเรียนและปีการศึกษา', 'sysadmin');
              }}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
              onCreateTermSnapshot={handleCreateTermSnapshot}
              onSeedToFirestore={async () => {
                try {
                  const res = await seedAllDataToFirestore(students, staff, school, config);
                  appendAudit(
                    `Seed ข้อมูลขึ้น Cloud Firestore สำเร็จ (นร. ${res.studentsCount} คน, ครู ${res.staffCount} ท่าน)`,
                    'sysadmin'
                  );
                  showToast(`อัปโหลดขึ้น Firestore สำเร็จ! นร. ${res.studentsCount} คน · ครู ${res.staffCount} ท่าน`);
                } catch (err) {
                  showToast(
                    err instanceof Error ? err.message : 'อัปโหลดขึ้น Firestore ไม่สำเร็จ (กรุณาตรวจสอบสิทธิ์/การล็อกอิน)',
                    'warning'
                  );
                }
              }}
              onNotify={showToast}
            />
          )}

          {role === 'teacher' && (
            <TeacherView
              tab={tab}
              students={students}
              staff={staff}
              activeStaffId={activeStaffId}
              lockedStaffId={lockedStaffId}
              onChangeActiveStaff={setActiveStaffId}
              config={config}
              onSelectStudent={(s, initialTab = 'graduation') => {
                setSelectedStudentTab(initialTab);
                setSelectedStudentId(s.id);
                appendAudit(`เปิดดูข้อมูลนักเรียน ${s.name} (${s.code})`);
              }}
              onQuickNotifyLine={(s) =>
                requestConfirm({
                  title: 'ยืนยันส่งข้อความ LINE หาผู้ปกครอง',
                  description: `ส่งข้อความแจ้งเตือนความก้าวหน้า (ซ่อนรายละเอียดบนหน้าจอล็อก) ถึงผู้ปกครองของ ${s.name} (${s.room}) ใช่หรือไม่?`,
                  confirmLabel: 'ส่งข้อความ LINE',
                  onConfirm: () =>
                    handleUpdateStudent(
                      { ...s, lineMessageState: s.parentConsent ? 2 : 1 },
                      `ส่งการแจ้งเตือน LINE ให้ผู้ปกครองของ ${s.name}`,
                      `ส่งข้อความ LINE ถึงผู้ปกครองของ ${s.name} แล้ว`
                    ),
                })
              }
              onBulkAssign={handleBulkAssign}
              onTogglePlanDone={handleTogglePlanDone}
              onImportStudents={handleImportStudents}
              onLoadRealSeed={handleLoadRealSeed}
              onNotify={showToast}
            />
          )}

          {role === 'admin' && authSession.isAdmin && (
            <AdminView
              tab={tab}
              students={students}
              staff={staff}
              config={config}
              school={school}
              auditLogs={auditLogs}
              roomUpdates={roomUpdates}
              onUpdateConfig={(next) => {
                setConfig(next);
                appendAudit('ปรับปรุงเกณฑ์ Early Warning', 'admin');
                showToast('บันทึกเกณฑ์ Early Warning แล้ว');
              }}
              onApprovePlan={handleApprovePlan}
              onRequestConfirm={requestConfirm}
              onOpenStudentTimeline={(s) => {
                setAdminTimelineStudentId(s.id);
                appendAudit(`ผู้บริหารเข้าดูประวัติการช่วยเหลือรายบุคคล: ${s.name} (รหัส ${s.code})`, 'admin');
              }}
              onReassignRoomAdvisor={(room, newAdvisorName) => {
                setStudents((prev) =>
                  prev.map((s) => (s.room === room ? { ...s, advisor: newAdvisorName } : s))
                );
                appendAudit(`โอนย้ายครูที่ปรึกษาทั้งห้อง ${room} ไปยัง ${newAdvisorName} (โอนสิทธิ์ PDPA แล้ว)`, 'admin');
                showToast(`โอนย้ายห้อง ${room} ให้ ${newAdvisorName} เรียบร้อยแล้ว`);
              }}
              onReassignStudentAdvisor={(studentId, newAdvisorName) => {
                const target = students.find((x) => x.id === studentId);
                setStudents((prev) =>
                  prev.map((s) => (s.id === studentId ? { ...s, advisor: newAdvisorName } : s))
                );
                appendAudit(
                  `โอนย้ายครูที่ปรึกษารายบุคคล: ${target?.name || studentId} ไปยัง ${newAdvisorName}`,
                  'admin'
                );
                showToast(`โอนย้าย ${target?.name || 'นักเรียน'} ให้ ${newAdvisorName} เรียบร้อยแล้ว`);
              }}
            />
          )}

          {role === 'student' && activeStudent && (
            <StudentView
              student={activeStudent}
              allStudents={students}
              onSwitchStudent={setActiveStudentCode}
              locked={authSession.role === 'student'}
              config={config}
              onToggleGoal={(goalIdx, done) =>
                handleUpdateStudent({
                  ...activeStudent,
                  goalsDone: { ...activeStudent.goalsDone, [goalIdx]: done },
                })
              }
              onSendAsk={(category, text, visibility) =>
                handleUpdateStudent(
                  {
                    ...activeStudent,
                    asks: [
                      ...activeStudent.asks,
                      {
                        id: `ask-${Date.now()}`,
                        category,
                        text,
                        visibility,
                        createdAt: new Date().toISOString(),
                      },
                    ],
                  },
                  'นักเรียนส่งข้อความขอความช่วยเหลือ (ไม่บันทึกเนื้อหาใน Audit Log ตาม PDPA)'
                )
              }
            />
          )}

          {role === 'parent' && activeParentChild && (
            <ParentView
              student={activeParentChild}
              childrenList={parentChildren}
              onSwitchChild={setActiveParentChildCode}
              authenticatedParent={authSession.role === 'parent'}
              config={config}
              onUpdate={handleUpdateStudent}
            />
          )}
        </div>

        <footer className="text-center text-xs text-slate-600 py-3">
          PTN-Student-Care v3.0 · {school.schoolName} {school.affiliation} ·{' '}
          <span className="font-bold text-[#2B3E50]">Dev By Kru.gorthailand</span>
        </footer>
      </main>

      {/* Mobile Floating Pill Bottom Nav */}
      <nav className="md:hidden fixed bottom-3 left-3 right-3 z-40 clay-bottom-nav px-3 py-2 flex items-center justify-around">
        {currentTabs.map((item, idx) => (
          <button
            key={item.label}
            type="button"
            onClick={() => setTab(idx)}
            className={`flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-full text-[11px] font-semibold transition ${
              tab === idx ? 'clay-sidebar-pill-active' : 'text-slate-300'
            }`}
          >
            {item.icon}
            <span className="truncate max-w-[72px]">{item.label}</span>
          </button>
        ))}
      </nav>

      {/* Teacher Ethics Protocol Modal (shown once before teacher views sensitive data) */}
      {role === 'teacher' && !ethicsAccepted && (
        <EthicsProtocolModal
          onAccept={() => {
            setEthicsAccepted(true);
            saveEthicsAccepted(true);
            appendAudit('ครูยอมรับข้อตกลงจริยธรรมการใช้ข้อมูล (Teacher Ethics Protocol)', 'teacher');
          }}
        />
      )}

      {/* Student Detail Bottom Sheet */}
      {selectedStudent && (
        <StudentDetailModal
          student={selectedStudent}
          staff={staff}
          config={config}
          initialTab={selectedStudentTab}
          onClose={() => setSelectedStudentId(null)}
          onUpdate={handleUpdateStudent}
          onRequestConfirm={requestConfirm}
        />
      )}

      {/* Admin Individual Student Care Timeline Sheet */}
      {adminTimelineStudent && (
        <AdminStudentTimelineSheet
          student={adminTimelineStudent}
          staff={staff}
          config={config}
          school={school}
          onClose={() => setAdminTimelineStudentId(null)}
          onApprovePlan={handleApprovePlan}
          onRequestConfirm={requestConfirm}
        />
      )}

      {/* First-Time Face Capture Onboarding: Mandatory for Student (Registry Photo) & Optional for Parent */}
      {role === 'student' && activeStudent && !activeStudent.studentPhotoUrl && (
        <FaceCaptureModal
          open={true}
          required={true}
          title="สแกนใบหน้าลงทะเบียนนักเรียน (ครั้งแรก)"
          subtitle="ระบบจะบันทึกภาพใบหน้าลงในทะเบียนประวัตินักเรียนรายบุคคล (จำเป็นสำหรับเข้าใช้งานครั้งแรก)"
          studentCode={activeStudent.code}
          storageFileName="student.webp"
          onSkip={() => {}}
          onComplete={(photoUrl) => {
            handleUpdateStudent(
              { ...activeStudent, studentPhotoUrl: photoUrl },
              `นักเรียนสแกนใบหน้าลงทะเบียนรายบุคคลครั้งแรก (${activeStudent.code})`,
              'บันทึกภาพใบหน้าเข้าทะเบียนรายบุคคลเรียบร้อยแล้ว'
            );
          }}
        />
      )}

      {role === 'parent' &&
        activeParentChild &&
        (authSession.role === 'parent' || activeParentChild.parentVerified) &&
        !(activeParentChild.guardians?.[0]?.photoUrl) &&
        !skippedOnboardingKeys[`par-${activeParentChild.code}`] && (
          <FaceCaptureModal
            open={true}
            title="ถ่ายภาพยืนยันตัวตนผู้ปกครอง (ครั้งแรก)"
            subtitle={`สำหรับผู้ปกครองของ ${activeParentChild.name} เพื่อความสะดวกในการติดต่อและเยี่ยมบ้าน`}
            studentCode={activeParentChild.code}
            storageFileName={`guardian_${activeParentChild.guardians?.[0]?.id || 'primary'}.webp`}
            onSkip={() =>
              setSkippedOnboardingKeys((prev) => ({ ...prev, [`par-${activeParentChild.code}`]: true }))
            }
            onComplete={(photoUrl, source) => {
              const first = activeParentChild.guardians?.[0] || {
                id: `g-${activeParentChild.code}-1`,
                name: `ผู้ปกครองของ ${activeParentChild.name.split(' ')[0]}`,
                relation: 'ผู้ปกครองหลัก',
                phone: activeParentChild.parentPhone || '',
                photoUrl: '',
              };
              const rest = (activeParentChild.guardians || []).slice(1);
              handleUpdateStudent(
                {
                  ...activeParentChild,
                  guardians: [
                    { ...first, photoUrl, photoSource: source, photoConsentAt: new Date().toISOString() },
                    ...rest,
                  ],
                },
                `ผู้ปกครองถ่ายภาพยืนยันตัวตนครั้งแรก (${activeParentChild.code})`,
                'บันทึกรูปผู้ปกครองเรียบร้อยแล้ว'
              );
            }}
          />
        )}

      {/* Role-Based User Guide Modal */}
      <UserGuideModal
        open={guideModalOpen}
        currentRole={role}
        onClose={() => setGuideModalOpen(false)}
      />

      {/* Global Confirm Dialog */}
      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />

      {/* Global Toast (Snackbar) */}
      <ClayToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

export default App;

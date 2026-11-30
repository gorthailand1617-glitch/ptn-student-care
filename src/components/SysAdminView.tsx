import React, { useMemo, useState } from 'react';
import {
  UserPlus,
  Building2,
  DatabaseBackup,
  Trash2,
  CheckCircle2,
  Shield,
  Download,
  Upload,
  History,
  KeyRound,
  Lock,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Sparkles,
} from 'lucide-react';
import { AdminCredential, SchoolProfile, Student, TeacherStaff } from '../types';
import { ConfirmDialogState } from './ui/ClayPrimitives';
import {
  generateRandomPassword,
  generateSalt,
  getEnvAdminCredential,
  hashPassword,
  verifyPassword,
} from '../utils/passwordCrypto';
import {
  exportStudentPasswordTemplateCsv,
  exportStudentPasswordTemplateExcel,
  parseStudentPasswordFile,
  StudentPasswordImportEntry,
} from '../utils/excelParser';

interface Props {
  tab: number; // 0=จัดการผู้ใช้ทุกคน, 1=ตั้งค่าโรงเรียน/ปีการศึกษา, 2=สำรองข้อมูล/Snapshot
  staff: TeacherStaff[];
  school: SchoolProfile;
  students: Student[];
  adminCredential: AdminCredential | null;
  onUpdateAdminCredential: (next: AdminCredential) => void;
  onUpdateStaff: (next: TeacherStaff[], auditAction: string) => void;
  onSetStudentPassword: (studentId: string, kind: 'student' | 'parent', password: string) => Promise<void>;
  onBulkSetStudentPasswords: (
    entries: StudentPasswordImportEntry[],
    onProgress?: (done: number, total: number) => void
  ) => Promise<{ studentUpdated: number; parentUpdated: number; notFoundCodes: string[] }>;
  onAddStudent: (code: string, name: string, room: string, parentPhone: string) => void;
  onDeleteStudent: (studentId: string) => void;
  onRequestConfirm: (dialog: Omit<ConfirmDialogState, 'open'>) => void;
  onUpdateSchool: (next: SchoolProfile) => void;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string) => void;
  onCreateTermSnapshot: (termLabel: string) => void;
  onSeedToFirestore: () => Promise<void>;
  onNotify?: (msg: string, variant?: 'success' | 'info' | 'warning') => void;
}

const STAFF_ROLE_LABELS: Record<TeacherStaff['staffRole'], string> = {
  sysadmin: 'แอดมินระบบ',
  admin: 'ผู้บริหาร',
  homeroom: 'ครูประจำชั้น',
  counselor: 'ครูแนะแนว',
  case_manager: 'ครูผู้ดูแลเคส',
};

const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

const PasswordToggleInput: React.FC<
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & { wrapperClassName?: string }
> = ({ wrapperClassName = '', className = '', ...props }) => {
  const [visible, setVisible] = useState(false);
  return (
    <div className={`relative ${wrapperClassName}`}>
      <input
        {...props}
        type={visible ? 'text' : 'password'}
        className={`${className} w-full pr-9`}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
        aria-pressed={visible}
        title={visible ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg opacity-70 hover:opacity-100 transition"
      >
        {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
};

export const SysAdminView: React.FC<Props> = ({
  tab,
  staff,
  school,
  students,
  adminCredential,
  onUpdateAdminCredential,
  onUpdateStaff,
  onSetStudentPassword,
  onBulkSetStudentPasswords,
  onAddStudent,
  onDeleteStudent,
  onRequestConfirm,
  onUpdateSchool,
  onExportBackup,
  onImportBackup,
  onCreateTermSnapshot,
  onSeedToFirestore,
  onNotify,
}) => {
  const [seedingCloud, setSeedingCloud] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffRole, setStaffRole] = useState<TeacherStaff['staffRole']>('homeroom');
  const [selectedRooms, setSelectedRooms] = useState<string[]>([]);

  // Inline password reset state for staff and students/parents
  const [editingStaffPwId, setEditingStaffPwId] = useState<string | null>(null);
  const [staffPwDraft, setStaffPwDraft] = useState('');
  const [editingStudentPw, setEditingStudentPw] = useState<{ id: string; kind: 'student' | 'parent' } | null>(null);
  const [studentPwDraft, setStudentPwDraft] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [bulkSummary, setBulkSummary] = useState<{
    studentUpdated: number;
    parentUpdated: number;
    blankRows: number;
    notFoundCount: number;
    errors: string[];
  } | null>(null);

  // Admin passcode change state
  const [currentAdminPw, setCurrentAdminPw] = useState('');
  const [newAdminPw, setNewAdminPw] = useState('');
  const [confirmAdminPw, setConfirmAdminPw] = useState('');

  const [stuCode, setStuCode] = useState('');
  const [stuName, setStuName] = useState('');
  const [stuRoom, setStuRoom] = useState('ม.1/1');
  const [stuPhone, setStuPhone] = useState('');
  const [stuSearch, setStuSearch] = useState('');
  const [schoolForm, setSchoolForm] = useState<SchoolProfile>(school);
  const [savedNotice, setSavedNotice] = useState('');
  const [snapshotTerm, setSnapshotTerm] = useState(`${school.academicYear}/${school.term}`);

  const allRooms = useMemo(() => {
    const set = new Set(students.map((s) => s.room));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
  }, [students]);

  const toggleRoom = (r: string) => {
    setSelectedRooms((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]));
  };

  const stuPwCount = useMemo(
    () => students.filter((s) => Boolean(s.studentPasswordHash && s.studentPasswordSalt)).length,
    [students]
  );
  const parPwCount = useMemo(
    () => students.filter((s) => Boolean(s.parentPasswordHash && s.parentPasswordSalt)).length,
    [students]
  );

  const handlePasswordFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBulkBusy(true);
    setBulkProgress(null);
    setBulkSummary(null);
    try {
      const parsed = await parseStudentPasswordFile(file);
      if (parsed.entries.length === 0) {
        setBulkSummary({
          studentUpdated: 0,
          parentUpdated: 0,
          blankRows: parsed.blankRows,
          notFoundCount: 0,
          errors: parsed.errors,
        });
        onNotify?.('ไม่พบรหัสผ่านใหม่ที่นำเข้าได้ในไฟล์ (ช่องรหัสผ่านว่าง หรือรูปแบบไม่ถูกต้อง)', 'warning');
        return;
      }

      const res = await onBulkSetStudentPasswords(parsed.entries, (done, total) => {
        setBulkProgress({ done, total });
      });
      const notFoundErrors = res.notFoundCodes.map((c) => `ไม่พบรหัสนักเรียน ${c} ในระบบ`);
      setBulkSummary({
        studentUpdated: res.studentUpdated,
        parentUpdated: res.parentUpdated,
        blankRows: parsed.blankRows,
        notFoundCount: res.notFoundCodes.length,
        errors: [...parsed.errors, ...notFoundErrors],
      });
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'นำเข้าไฟล์รหัสผ่านไม่สำเร็จ', 'warning');
    } finally {
      setBulkBusy(false);
      setBulkProgress(null);
    }
  };

  const handleAutoGeneratePasswords = () => {
    const prefilled: Record<string, { studentPassword?: string; parentPassword?: string }> = {};
    const entries: StudentPasswordImportEntry[] = [];
    let unsetStu = 0;
    let unsetPar = 0;

    students.forEach((s, idx) => {
      const needStu = !(s.studentPasswordHash && s.studentPasswordSalt);
      const needPar = !(s.parentPasswordHash && s.parentPasswordSalt);
      if (!needStu && !needPar) return;

      const stuPw = needStu ? generateRandomPassword(8) : undefined;
      const parPw = needPar ? generateRandomPassword(8) : undefined;
      if (stuPw) unsetStu++;
      if (parPw) unsetPar++;
      prefilled[s.code] = { studentPassword: stuPw, parentPassword: parPw };
      entries.push({
        code: s.code,
        studentPassword: stuPw,
        parentPassword: parPw,
        rowNumber: idx + 1,
      });
    });

    if (entries.length === 0) {
      onNotify?.('นักเรียนและผู้ปกครองทุกคนมีรหัสผ่านครบแล้ว', 'info');
      return;
    }

    onRequestConfirm({
      title: 'ยืนยันการสุ่มรหัสผ่านอัตโนมัติ & ส่งออก Excel',
      description: `ระบบจะสร้างรหัสผ่านแบบสุ่ม 8 หลักสำหรับบัญชีที่ยังไม่ตั้งรหัสผ่าน (นักเรียน ${unsetStu} คน, ผู้ปกครอง ${unsetPar} คน) และดาวน์โหลดเป็นไฟล์ Excel ทันที — กรุณาเก็บรักษาไฟล์เป็นความลับและลบออกหลังแจกจ่ายแล้ว`,
      confirmLabel: 'สุ่มรหัสและดาวน์โหลด Excel',
      onConfirm: async () => {
        setBulkBusy(true);
        setBulkProgress(null);
        setBulkSummary(null);
        try {
          const res = await onBulkSetStudentPasswords(entries, (done, total) => {
            setBulkProgress({ done, total });
          });
          await exportStudentPasswordTemplateExcel(
            students,
            prefilled,
            `PTN-Student-Passwords-Generated-${new Date().toISOString().slice(0, 10)}.xlsx`
          );
          setBulkSummary({
            studentUpdated: res.studentUpdated,
            parentUpdated: res.parentUpdated,
            blankRows: 0,
            notFoundCount: res.notFoundCodes.length,
            errors: [],
          });
        } catch (err) {
          onNotify?.(err instanceof Error ? err.message : 'สุ่มรหัสผ่านไม่สำเร็จ', 'warning');
        } finally {
          setBulkBusy(false);
          setBulkProgress(null);
        }
      },
    });
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (staffPassword && staffPassword.length < 6) {
      onNotify?.('รหัสผ่านบุคลากรต้องมีความยาวอย่างน้อย 6 ตัวอักษร', 'warning');
      return;
    }

    let passwordHash: string | undefined;
    let passwordSalt: string | undefined;
    let passwordUpdatedAt: string | undefined;
    if (staffPassword) {
      passwordSalt = generateSalt();
      passwordHash = await hashPassword(staffPassword, passwordSalt);
      passwordUpdatedAt = new Date().toISOString();
    }

    const item: TeacherStaff = {
      id: `staff-${Date.now()}`,
      name: name.trim(),
      email: email.trim(),
      phone: phone.trim(),
      staffRole,
      rooms: staffRole === 'homeroom' ? selectedRooms : [],
      active: true,
      passwordHash,
      passwordSalt,
      passwordUpdatedAt,
    };
    onUpdateStaff([item, ...staff], `เพิ่มบุคลากร: ${item.name} (${STAFF_ROLE_LABELS[item.staffRole]})`);
    setName('');
    setEmail('');
    setPhone('');
    setStaffPassword('');
    setSelectedRooms([]);
  };

  const handleSaveStaffPassword = async (member: TeacherStaff) => {
    if (staffPwDraft.length < 6) {
      onNotify?.('รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร', 'warning');
      return;
    }
    const salt = generateSalt();
    const hash = await hashPassword(staffPwDraft, salt);
    const next = staff.map((s) =>
      s.id === member.id
        ? { ...s, passwordHash: hash, passwordSalt: salt, passwordUpdatedAt: new Date().toISOString() }
        : s
    );
    onUpdateStaff(next, `Admin กำหนด/รีเซ็ตรหัสผ่านให้ ${member.name}`);
    setEditingStaffPwId(null);
    setStaffPwDraft('');
  };

  const handleChangeAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeCred = adminCredential || getEnvAdminCredential();
    if (!activeCred) {
      onNotify?.('ไม่พบรหัสผ่าน Admin ตั้งต้นใน .env.local', 'warning');
      return;
    }
    const validCurrent = await verifyPassword(currentAdminPw, activeCred.salt, activeCred.hash);
    if (!validCurrent) {
      onNotify?.('รหัสผ่าน Admin ปัจจุบันไม่ถูกต้อง', 'warning');
      return;
    }
    if (newAdminPw.length < 6) {
      onNotify?.('รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร', 'warning');
      return;
    }
    if (newAdminPw !== confirmAdminPw) {
      onNotify?.('ยืนยันรหัสผ่านใหม่ไม่ตรงกัน', 'warning');
      return;
    }
    const nextSalt = generateSalt();
    const nextHash = await hashPassword(newAdminPw, nextSalt);
    onUpdateAdminCredential({
      salt: nextSalt,
      hash: nextHash,
      updatedAt: new Date().toISOString(),
    });
    setCurrentAdminPw('');
    setNewAdminPw('');
    setConfirmAdminPw('');
  };

  const handleToggleActive = (id: string) => {
    const target = staff.find((s) => s.id === id);
    if (!target) return;
    const next = staff.map((s) => (s.id === id ? { ...s, active: !s.active } : s));
    onUpdateStaff(next, `${target.active ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}บัญชีครู ${target.name}`);
  };

  const handleDeleteStaff = (id: string) => {
    const target = staff.find((s) => s.id === id);
    if (!target) return;
    onRequestConfirm({
      title: 'ยืนยันการลบผู้ใช้งาน',
      description: `ต้องการลบ "${target.name}" (${STAFF_ROLE_LABELS[target.staffRole]}) ออกจากระบบใช่หรือไม่?`,
      confirmLabel: 'ลบผู้ใช้นี้',
      danger: true,
      onConfirm: () => {
        onUpdateStaff(
          staff.filter((s) => s.id !== id),
          `ลบผู้ใช้งาน ${target.name} (${STAFF_ROLE_LABELS[target.staffRole]})`
        );
      },
    });
  };

  // Tab 1: School Profile & Academic Year
  if (tab === 1) {
    return (
      <div className="clay-card p-5 space-y-4">
        <h2 className="text-lg font-bold text-[#2B3E50] flex items-center gap-2">
          <Building2 className="w-5 h-5 text-[#4A7C82]" /> ตั้งค่าข้อมูลโรงเรียน ปีการศึกษา และ LINE LIFF
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="school-name" className="text-xs font-semibold text-[#2B3E50] block mb-1">ชื่อสถานศึกษา</label>
            <input
              id="school-name"
              name="schoolName"
              type="text"
              value={schoolForm.schoolName}
              onChange={(e) => setSchoolForm({ ...schoolForm, schoolName: e.target.value })}
              className="clay-input w-full px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="school-affiliation" className="text-xs font-semibold text-[#2B3E50] block mb-1">สังกัด</label>
            <input
              id="school-affiliation"
              name="affiliation"
              type="text"
              value={schoolForm.affiliation}
              onChange={(e) => setSchoolForm({ ...schoolForm, affiliation: e.target.value })}
              className="clay-input w-full px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="school-year" className="text-xs font-semibold text-[#2B3E50] block mb-1">ปีการศึกษา</label>
            <input
              id="school-year"
              name="academicYear"
              type="text"
              value={schoolForm.academicYear}
              onChange={(e) => setSchoolForm({ ...schoolForm, academicYear: e.target.value })}
              className="clay-input w-full px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="school-term" className="text-xs font-semibold text-[#2B3E50] block mb-1">ภาคเรียน</label>
            <select
              id="school-term"
              name="term"
              value={schoolForm.term}
              onChange={(e) => setSchoolForm({ ...schoolForm, term: e.target.value })}
              className="clay-input w-full px-3 py-2 text-sm"
            >
              <option value="1">ภาคเรียนที่ 1</option>
              <option value="2">ภาคเรียนที่ 2</option>
            </select>
          </div>
          <div>
            <label htmlFor="school-director" className="text-xs font-semibold text-[#2B3E50] block mb-1">ชื่อผู้ลงนามในรายงาน PDF</label>
            <input
              id="school-director"
              name="directorName"
              type="text"
              value={schoolForm.directorName}
              onChange={(e) => setSchoolForm({ ...schoolForm, directorName: e.target.value })}
              className="clay-input w-full px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="school-director-title" className="text-xs font-semibold text-[#2B3E50] block mb-1">ตำแหน่งผู้ลงนาม</label>
            <input
              id="school-director-title"
              name="directorTitle"
              type="text"
              value={schoolForm.directorTitle}
              onChange={(e) => setSchoolForm({ ...schoolForm, directorTitle: e.target.value })}
              className="clay-input w-full px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="school-liff" className="text-xs font-semibold text-[#2B3E50] block mb-1">LINE LIFF ID</label>
            <input
              id="school-liff"
              name="lineLiffId"
              type="text"
              value={schoolForm.lineLiffId}
              onChange={(e) => setSchoolForm({ ...schoolForm, lineLiffId: e.target.value })}
              placeholder="เช่น 2001234567-xxxxxxxx"
              className="clay-input w-full px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="school-webhook" className="text-xs font-semibold text-[#2B3E50] block mb-1">LINE Webhook Endpoint</label>
            <input
              id="school-webhook"
              name="lineWebhookUrl"
              type="text"
              value={schoolForm.lineWebhookUrl}
              onChange={(e) => setSchoolForm({ ...schoolForm, lineWebhookUrl: e.target.value })}
              placeholder="https://asia-southeast1-...cloudfunctions.net/..."
              className="clay-input w-full px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="flex items-center gap-3 pt-2">
          <button
            onClick={() => {
              onUpdateSchool(schoolForm);
              setSavedNotice('บันทึกการตั้งค่าโรงเรียนเรียบร้อยแล้ว ✓');
              setTimeout(() => setSavedNotice(''), 3000);
            }}
            className="clay-btn-primary px-6 py-2.5 text-sm font-semibold"
          >
            บันทึกการตั้งค่า
          </button>
          {savedNotice && <span className="text-xs font-semibold text-emerald-400">{savedNotice}</span>}
        </div>
      </div>
    );
  }

  // Tab 2: Backup, Restore & Longitudinal Cohort Snapshot
  if (tab === 2) {
    return (
      <div className="space-y-5">
        <div className="clay-card p-5 space-y-3">
          <h2 className="text-lg font-bold text-[#2B3E50] flex items-center gap-2">
            <History className="w-5 h-5 text-[#4A7C82]" /> บันทึก Snapshot รายภาคเรียน (Longitudinal Cohort)
          </h2>
          <p className="text-xs text-slate-600">
            บันทึกสถานะความเสี่ยงและจำนวนเกณฑ์ที่ผ่านของนักเรียนทุกคนในภาคเรียนปัจจุบัน เพื่อใช้วิเคราะห์แนวโน้มระยะยาวและประสิทธิผลของแผนช่วยเหลือข้ามภาคเรียน
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              id="snapshot-term"
              name="snapshotTerm"
              type="text"
              value={snapshotTerm}
              onChange={(e) => setSnapshotTerm(e.target.value)}
              placeholder="เช่น 2569/1"
              className="clay-input px-3 py-2 text-sm w-44"
            />
            <button
              onClick={() => onCreateTermSnapshot(snapshotTerm)}
              className="clay-btn-primary px-5 py-2 text-xs font-semibold"
            >
              บันทึก Snapshot ภาคเรียนนี้ ({students.length} คน)
            </button>
          </div>
        </div>

        <div className="clay-card p-5 space-y-3">
          <h2 className="text-lg font-bold text-[#2B3E50] flex items-center gap-2">
            <DatabaseBackup className="w-5 h-5 text-[#4A7C82]" /> สำรองและกู้คืนข้อมูลทั้งระบบ (JSON Backup)
          </h2>
          <div className="flex flex-wrap gap-3">
            <button
              disabled={seedingCloud}
              onClick={async () => {
                setSeedingCloud(true);
                try {
                  await onSeedToFirestore();
                } finally {
                  setSeedingCloud(false);
                }
              }}
              className="clay-btn-primary px-5 py-2.5 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Upload className="w-4 h-4" />
              {seedingCloud
                ? 'กำลังอัปโหลดขึ้น Cloud Firestore...'
                : `Seed ข้อมูลนักเรียน (${students.length}) และครู (${staff.length}) ขึ้น Firestore`}
            </button>
            <button
              onClick={onExportBackup}
              className="clay-btn-soft px-5 py-2.5 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" /> ดาวน์โหลดไฟล์สำรองข้อมูล (.json)
            </button>
            <label className="clay-btn-soft px-5 py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-4 h-4 text-[#4A7C82]" /> กู้คืนจากไฟล์สำรอง (.json)
              <input
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > MAX_BACKUP_BYTES) {
                    onNotify?.('ไฟล์สำรองต้องมีขนาดไม่เกิน 10 MB', 'warning');
                    e.target.value = '';
                    return;
                  }
                  const reader = new FileReader();
                  reader.onload = () => onImportBackup(String(reader.result || ''));
                  reader.readAsText(file, 'utf-8');
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>
      </div>
    );
  }

  // Tab 0: Staff, Student/Parent & Admin Password Management
  return (
    <div className="space-y-5">
      {/* Admin Passcode Management */}
      <form onSubmit={handleChangeAdminPassword} className="clay-card p-5 space-y-3">
        <h2 className="text-lg font-bold text-[#2B3E50] flex items-center gap-2">
          <Lock className="w-5 h-5 text-[#4A7C82]" /> เปลี่ยนรหัสผ่านผู้ดูแลระบบ (Admin Passcode)
        </h2>
        <p className="text-xs text-slate-600">
          รหัสผ่านถูกจัดเก็บด้วยอัลกอริทึม PBKDF2-SHA256 แบบใส่ Salt เฉพาะตัว ไม่เก็บรหัสผ่านจริงในโค้ด
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <PasswordToggleInput
            id="admin-pw-current"
            name="currentAdminPassword"
            autoComplete="current-password"
            required
            value={currentAdminPw}
            onChange={(e) => setCurrentAdminPw(e.target.value)}
            placeholder="รหัสผ่าน Admin ปัจจุบัน"
            className="clay-input px-3 py-2 text-sm"
          />
          <PasswordToggleInput
            id="admin-pw-new"
            name="newAdminPassword"
            autoComplete="new-password"
            required
            value={newAdminPw}
            onChange={(e) => setNewAdminPw(e.target.value)}
            placeholder="รหัสผ่านใหม่ (อย่างน้อย 6 ตัว)"
            className="clay-input px-3 py-2 text-sm"
          />
          <PasswordToggleInput
            id="admin-pw-confirm"
            name="confirmAdminPassword"
            autoComplete="new-password"
            required
            value={confirmAdminPw}
            onChange={(e) => setConfirmAdminPw(e.target.value)}
            placeholder="ยืนยันรหัสผ่านใหม่"
            className="clay-input px-3 py-2 text-sm"
          />
        </div>
        <button type="submit" className="clay-btn-primary px-5 py-2 text-xs font-semibold inline-flex items-center gap-1.5">
          <KeyRound className="w-3.5 h-3.5" /> บันทึกรหัสผ่าน Admin ใหม่
        </button>
      </form>

      {/* Add Staff + Initial Password */}
      <form onSubmit={handleAddStaff} className="clay-card p-5 space-y-3">
        <h2 className="text-lg font-bold text-[#2B3E50] flex items-center gap-2">
          <UserPlus className="w-5 h-5 text-[#4A7C82]" /> เพิ่มครูประจำชั้น / ครูแนะแนว / ครูผู้ดูแลเคส
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <input
            id="staff-add-name"
            name="staffName"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="ชื่อ - สกุล (เช่น ครูสมหญิง รักเด็ก)"
            className="clay-input px-3 py-2 text-sm"
          />
          <input
            id="staff-add-email"
            name="staffEmail"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="อีเมล (สำหรับเข้าสู่ระบบ)"
            className="clay-input px-3 py-2 text-sm"
          />
          <input
            id="staff-add-phone"
            name="staffPhone"
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="เบอร์โทรติดต่อ"
            className="clay-input px-3 py-2 text-sm"
          />
          <PasswordToggleInput
            id="staff-add-password"
            name="staffPassword"
            autoComplete="new-password"
            value={staffPassword}
            onChange={(e) => setStaffPassword(e.target.value)}
            placeholder="รหัสผ่านเริ่มต้น (≥6 ตัว)"
            className="clay-input px-3 py-2 text-sm"
          />
          <select
            id="staff-add-role"
            name="staffRole"
            value={staffRole}
            onChange={(e) => setStaffRole(e.target.value as TeacherStaff['staffRole'])}
            className="clay-input px-3 py-2 text-sm"
          >
            <option value="sysadmin">แอดมินระบบ (SysAdmin)</option>
            <option value="admin">ผู้บริหาร (Admin)</option>
            <option value="homeroom">ครูประจำชั้น (Homeroom)</option>
            <option value="case_manager">ครูผู้ดูแลเคส (Case Manager)</option>
            <option value="counselor">ครูแนะแนว (Counselor)</option>
          </select>
        </div>

        {staffRole === 'homeroom' && (
          <div>
            <label className="text-xs font-semibold text-[#2B3E50] block mb-1.5">
              เลือกห้องที่ปรึกษาที่รับผิดชอบ (เลือกได้หลายห้อง):
            </label>
            <div className="flex flex-wrap gap-1.5">
              {allRooms.map((r) => {
                const active = selectedRooms.includes(r);
                return (
                  <button
                    type="button"
                    key={r}
                    onClick={() => toggleRoom(r)}
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold transition ${
                      active ? 'bg-[#4A7C82] text-white' : 'bg-white/70 text-slate-700 hover:bg-white'
                    }`}
                  >
                    {r}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <button type="submit" className="clay-btn-primary px-5 py-2 text-xs font-semibold">
          เพิ่มบุคลากรเข้าสู่ระบบ
        </button>
      </form>

      {/* Staff List + Password Assignment */}
      <div className="clay-card p-5 space-y-3">
        <h3 className="font-bold text-[#2B3E50] flex items-center gap-2">
          <Shield className="w-4 h-4 text-[#4A7C82]" /> รายชื่อบุคลากรและรหัสผ่าน ({staff.length} คน)
        </h3>
        <div className="space-y-2">
          {staff.map((s) => {
            const hasPw = Boolean(s.passwordHash && s.passwordSalt);
            const isEditingPw = editingStaffPwId === s.id;
            return (
              <div key={s.id} className="clay-card-light p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-[#2B3E50]">{s.name}</span>
                      <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#4A7C82]/15 text-[#2B3E50]">
                        {STAFF_ROLE_LABELS[s.staffRole]}
                      </span>
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${
                          hasPw ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {hasPw ? 'ตั้งรหัสแล้ว' : 'ยังไม่ตั้งรหัส'}
                      </span>
                      {!s.active && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-semibold">
                          ปิดใช้งาน
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {s.email || 'ยังไม่ระบุอีเมล'} {s.phone && `· ${s.phone}`}
                      {s.rooms.length > 0 && ` · ห้องที่ปรึกษา: ${s.rooms.join(', ')}`}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingStaffPwId(isEditingPw ? null : s.id);
                        setStaffPwDraft('');
                      }}
                      className="clay-btn-primary px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <KeyRound className="w-3.5 h-3.5" /> {hasPw ? 'รีเซ็ตรหัส' : 'กำหนดรหัส'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleActive(s.id)}
                      className="clay-btn-soft px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#4A7C82]" />
                      {s.active ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteStaff(s.id)}
                      className="text-slate-400 hover:text-rose-500 p-1.5"
                      title="ลบ"
                      aria-label={`ลบ ${s.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {isEditingPw && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/15">
                    <PasswordToggleInput
                      autoComplete="new-password"
                      value={staffPwDraft}
                      onChange={(e) => setStaffPwDraft(e.target.value)}
                      placeholder={`กำหนดรหัสผ่านใหม่ให้ ${s.name} (≥6 ตัว)`}
                      wrapperClassName="flex-1 min-w-[200px]"
                      className="clay-input px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveStaffPassword(s)}
                      className="clay-btn-primary px-3.5 py-1.5 text-xs font-bold"
                    >
                      บันทึกรหัสผ่าน
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingStaffPwId(null)}
                      className="clay-btn-soft px-3 py-1.5 text-xs font-semibold"
                    >
                      ยกเลิก
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Add, Password-Assign & Delete Students / Parents */}
      <div className="clay-card p-5 space-y-4">
        <h3 className="font-bold text-[#2B3E50] flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-[#4A7C82]" /> จัดการบัญชีและรหัสผ่านนักเรียน / ผู้ปกครอง ({students.length} คน)
        </h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!stuCode.trim() || !stuName.trim()) return;
            onAddStudent(stuCode.trim(), stuName.trim(), stuRoom, stuPhone.trim());
            setStuCode('');
            setStuName('');
            setStuPhone('');
          }}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5"
        >
          <input
            id="stu-add-code"
            name="stuCode"
            type="text"
            required
            value={stuCode}
            onChange={(e) => setStuCode(e.target.value)}
            placeholder="เลขประจำตัว นร."
            className="clay-input px-3 py-2 text-xs"
          />
          <input
            id="stu-add-name"
            name="stuName"
            type="text"
            required
            value={stuName}
            onChange={(e) => setStuName(e.target.value)}
            placeholder="ชื่อ - สกุลนักเรียน"
            className="clay-input px-3 py-2 text-xs"
          />
          <select
            id="stu-add-room"
            name="stuRoom"
            value={stuRoom}
            onChange={(e) => setStuRoom(e.target.value)}
            className="clay-input px-3 py-2 text-xs"
          >
            {allRooms.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          <input
            id="stu-add-phone"
            name="stuPhone"
            type="text"
            value={stuPhone}
            onChange={(e) => setStuPhone(e.target.value)}
            placeholder="เบอร์ผู้ปกครอง (ไม่บังคับ)"
            className="clay-input px-3 py-2 text-xs"
          />
          <button type="submit" className="clay-btn-primary px-4 py-2 text-xs font-bold">
            + เพิ่มนักเรียน
          </button>
        </form>

        {/* Bulk Password Export / Import Toolbar */}
        <div className="clay-card-light p-3.5 rounded-2xl space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-[#2B3E50] flex items-center gap-1.5">
              <FileSpreadsheet className="w-4 h-4 text-[#4A7C82]" />
              ส่งออก / นำเข้ารหัสผ่านนักเรียนและผู้ปกครองแบบกลุ่ม (.xlsx / .csv)
            </div>
            <div className="text-[11px] text-slate-600 font-semibold">
              นร. ตั้งรหัสแล้ว {stuPwCount}/{students.length} คน · ผปค. ตั้งรหัสแล้ว {parPwCount}/{students.length} คน
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={async () => {
                await exportStudentPasswordTemplateExcel(students);
                onNotify?.('ดาวน์โหลดไฟล์แม่แบบรหัสผ่าน (.xlsx) เรียบร้อยแล้ว');
              }}
              className="clay-btn-soft px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" /> ส่งออกแม่แบบ Excel (.xlsx)
            </button>

            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => {
                exportStudentPasswordTemplateCsv(students);
                onNotify?.('ดาวน์โหลดไฟล์แม่แบบรหัสผ่าน (.csv) เรียบร้อยแล้ว');
              }}
              className="clay-btn-soft px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" /> ส่งออกแม่แบบ CSV (.csv)
            </button>

            <label
              className={`clay-btn-primary px-3.5 py-1.5 text-xs font-bold inline-flex items-center gap-1.5 ${
                bulkBusy ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
              }`}
            >
              <Upload className="w-3.5 h-3.5" /> นำเข้าไฟล์รหัสผ่าน (.xlsx / .csv)
              <input
                type="file"
                accept=".xlsx,.csv"
                disabled={bulkBusy}
                onChange={handlePasswordFileChange}
                className="hidden"
              />
            </label>

            <button
              type="button"
              disabled={bulkBusy}
              onClick={handleAutoGeneratePasswords}
              className="clay-btn-soft px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#4A7C82]" /> สุ่มรหัสให้คนที่ยังไม่ตั้ง & ส่งออก Excel
            </button>
          </div>

          <p className="text-[11px] text-slate-500">
            กรอกรหัสผ่านตั้งแต่ 6 ตัวอักษรขึ้นไปในคอลัมน์ “รหัสผ่านนักเรียนใหม่” หรือ “รหัสผ่านผู้ปกครองใหม่” (เว้นว่างช่องที่ไม่ต้องการเปลี่ยน) แล้วนำเข้าไฟล์กลับมา ระบบจะเข้ารหัส PBKDF2-SHA256 อัตโนมัติ
          </p>

          {bulkBusy && bulkProgress && (
            <div className="space-y-1 pt-1">
              <div className="flex justify-between text-[11px] font-semibold text-[#2B3E50]">
                <span>กำลังเข้ารหัส PBKDF2-SHA256...</span>
                <span>{bulkProgress.done}/{bulkProgress.total} คน</span>
              </div>
              <div className="h-2 rounded-full bg-slate-300/60 overflow-hidden">
                <div
                  className="h-full bg-[#4A7C82] transition-all"
                  style={{ width: `${Math.round((bulkProgress.done / Math.max(1, bulkProgress.total)) * 100)}%` }}
                />
              </div>
            </div>
          )}

          {bulkSummary && (
            <div className="rounded-xl bg-white/10 border border-white/15 p-2.5 space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#2B3E50]">
                  สรุปผลการจัดการรหัสผ่านแบบกลุ่ม: นักเรียน {bulkSummary.studentUpdated} คน · ผู้ปกครอง {bulkSummary.parentUpdated} คน
                  {bulkSummary.blankRows > 0 && ` · ข้ามแถวว่าง ${bulkSummary.blankRows} แถว`}
                  {bulkSummary.notFoundCount > 0 && ` · ไม่พบรหัส ${bulkSummary.notFoundCount} รายการ`}
                </span>
                <button
                  type="button"
                  onClick={() => setBulkSummary(null)}
                  className="text-slate-500 hover:text-slate-700 font-semibold"
                >
                  ปิด
                </button>
              </div>
              {bulkSummary.errors.length > 0 && (
                <ul className="list-disc pl-4 text-rose-400 space-y-0.5">
                  {bulkSummary.errors.slice(0, 6).map((errMsg, idx) => (
                    <li key={idx}>{errMsg}</li>
                  ))}
                  {bulkSummary.errors.length > 6 && (
                    <li>และอีก {bulkSummary.errors.length - 6} รายการ</li>
                  )}
                </ul>
              )}
            </div>
          )}
        </div>

        <input
          id="stu-search-manage"
          name="stuSearch"
          type="search"
          value={stuSearch}
          onChange={(e) => setStuSearch(e.target.value)}
          placeholder="ค้นหาชื่อ รหัส หรือห้องเรียนเพื่อกำหนดรหัสผ่าน / ลบ..."
          className="clay-input w-full px-3 py-2 text-xs"
        />

        <div className="max-h-72 overflow-y-auto space-y-1.5">
          {students
            .filter((s) => {
              const q = stuSearch.trim().toLowerCase();
              return !q || s.name.toLowerCase().includes(q) || s.code.includes(q) || s.room.includes(q);
            })
            .slice(0, 30)
            .map((s) => {
              const hasStuPw = Boolean(s.studentPasswordHash && s.studentPasswordSalt);
              const hasParPw = Boolean(s.parentPasswordHash && s.parentPasswordSalt);
              const isEditingThis = editingStudentPw?.id === s.id;
              return (
                <div key={s.id} className="clay-card-light px-3.5 py-2.5 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-[#2B3E50]">{s.name}</span>
                      <span className="text-slate-500">· รหัส {s.code} · {s.room}</span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${hasStuPw ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                        นร.: {hasStuPw ? 'ตั้งแล้ว' : 'ยังไม่ตั้ง'}
                      </span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${hasParPw ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                        ผปค.: {hasParPw ? 'ตั้งแล้ว' : 'ยังไม่ตั้ง'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingStudentPw(
                            isEditingThis && editingStudentPw?.kind === 'student'
                              ? null
                              : { id: s.id, kind: 'student' }
                          );
                          setStudentPwDraft('');
                        }}
                        className="clay-btn-soft px-2.5 py-1 text-[11px] font-semibold"
                      >
                        ตั้งรหัส นร.
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingStudentPw(
                            isEditingThis && editingStudentPw?.kind === 'parent'
                              ? null
                              : { id: s.id, kind: 'parent' }
                          );
                          setStudentPwDraft('');
                        }}
                        className="clay-btn-soft px-2.5 py-1 text-[11px] font-semibold"
                      >
                        ตั้งรหัส ผปค.
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onRequestConfirm({
                            title: 'ยืนยันการลบนักเรียน',
                            description: `ต้องการลบข้อมูลของ ${s.name} (รหัส ${s.code} · ${s.room}) ออกจากระบบใช่หรือไม่?`,
                            confirmLabel: 'ลบนักเรียนคนนี้',
                            danger: true,
                            onConfirm: () => onDeleteStudent(s.id),
                          })
                        }
                        className="text-rose-400 hover:text-rose-300 p-1 inline-flex items-center gap-1 font-semibold"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> ลบ
                      </button>
                    </div>
                  </div>

                  {isEditingThis && editingStudentPw && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/15">
                      <PasswordToggleInput
                        autoComplete="new-password"
                        value={studentPwDraft}
                        onChange={(e) => setStudentPwDraft(e.target.value)}
                        placeholder={`รหัสผ่านสำหรับ${editingStudentPw.kind === 'student' ? 'นักเรียน' : 'ผู้ปกครอง'} (≥6 ตัว)`}
                        wrapperClassName="flex-1 min-w-[200px]"
                        className="clay-input px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (studentPwDraft.length < 6) {
                            onNotify?.('รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร', 'warning');
                            return;
                          }
                          await onSetStudentPassword(s.id, editingStudentPw.kind, studentPwDraft);
                          setEditingStudentPw(null);
                          setStudentPwDraft('');
                        }}
                        className="clay-btn-primary px-3 py-1.5 text-xs font-bold"
                      >
                        บันทึก
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingStudentPw(null)}
                        className="clay-btn-soft px-2.5 py-1.5 text-xs font-semibold"
                      >
                        ยกเลิก
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      </div>
    </div>
  );
};

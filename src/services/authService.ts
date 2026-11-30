import {
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import { auth, isFirebaseConfigured } from '../lib/firebase';
import { AdminCredential, Role, Student, TeacherStaff } from '../types';
import { getEnvAdminCredential, getEnvExecutiveCredential, verifyPassword } from '../utils/passwordCrypto';

export interface AuthSession {
  mode: 'firebase' | 'school';
  email?: string;
  displayName: string;
  role: Role;
  claimRole?: 'sysadmin' | 'admin' | 'teacher' | 'counselor' | 'case_manager' | 'student' | 'parent';
  isAdmin?: boolean;
  staffId?: string;
  allowedRooms?: string[];
  studentCode?: string;
}

function mapStaffRoleToAppRole(staffRole: TeacherStaff['staffRole']): Role {
  if (staffRole === 'sysadmin') return 'sysadmin';
  if (staffRole === 'admin') return 'admin';
  return 'teacher';
}

function mapClaimRoleToAppRole(claimRole: string): Role | null {
  if (claimRole === 'sysadmin' || claimRole === 'admin' || claimRole === 'student' || claimRole === 'parent') {
    return claimRole;
  }
  if (claimRole === 'teacher' || claimRole === 'counselor' || claimRole === 'case_manager') {
    return 'teacher';
  }
  return null;
}

function mapFirebaseAuthError(err: unknown): Error {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code) : '';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) {
    return new Error('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
  }
  if (code.includes('too-many-requests')) {
    return new Error('พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่');
  }
  if (code.includes('popup-closed-by-user')) {
    return new Error('ยกเลิกการเข้าสู่ระบบด้วย Google');
  }
  if (err instanceof Error && !err.message.includes('Firebase:')) {
    return err;
  }
  return new Error('ไม่สามารถเข้าสู่ระบบ Firebase ได้ กรุณาตรวจสอบสิทธิ์บัญชีหรือการเชื่อมต่อ');
}

export async function resolveFirebaseUserSession(
  user: User,
  staff: TeacherStaff[]
): Promise<AuthSession> {
  const tokenResult = await user.getIdTokenResult();
  const claims = tokenResult.claims as {
    role?: string;
    rooms?: string[];
    room?: string;
    studentCode?: string;
  };

  const validClaimRoles = ['sysadmin', 'admin', 'teacher', 'counselor', 'case_manager', 'student', 'parent'];
  if (claims.role && validClaimRoles.includes(claims.role)) {
    const appRole = mapClaimRoleToAppRole(claims.role)!;
    const isAdmin = appRole === 'sysadmin' || appRole === 'admin';
    const allowedRooms = Array.isArray(claims.rooms)
      ? claims.rooms
      : typeof claims.room === 'string' && claims.room
      ? [claims.room]
      : undefined;

    const matched = staff.find(
      (s) => s.email.toLowerCase() === (user.email || '').toLowerCase() && s.active
    );

    return {
      mode: 'firebase',
      email: user.email || undefined,
      displayName: user.displayName || matched?.name || user.email || 'ผู้ใช้งาน',
      role: appRole,
      claimRole: claims.role as AuthSession['claimRole'],
      isAdmin,
      staffId: matched?.id,
      allowedRooms,
      studentCode: typeof claims.studentCode === 'string' ? claims.studentCode : undefined,
    };
  }

  await signOut(auth!).catch(() => {});
  throw new Error('บัญชีนี้ยังไม่ได้รับสิทธิ์ (Custom Claims) จากผู้ดูแลระบบ กรุณาติดต่อ Admin');
}

export function subscribeFirebaseAuth(
  staff: TeacherStaff[],
  onAuthenticated: (session: AuthSession) => void
): () => void {
  if (!isFirebaseConfigured || !auth) return () => {};
  return onAuthStateChanged(auth, (user) => {
    if (!user) return;
    resolveFirebaseUserSession(user, staff)
      .then(onAuthenticated)
      .catch(() => {
        // Ignore unprovisioned user on background restore
      });
  });
}

export async function loginWithEmail(
  email: string,
  password: string,
  staff: TeacherStaff[]
): Promise<AuthSession> {
  if (!isFirebaseConfigured || !auth) {
    throw new Error('ยังไม่ได้ตั้งค่า Firebase Auth (.env.local)');
  }
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    return await resolveFirebaseUserSession(cred.user, staff);
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }
}

export async function loginWithGoogle(staff: TeacherStaff[]): Promise<AuthSession> {
  if (!isFirebaseConfigured || !auth) {
    throw new Error('ยังไม่ได้ตั้งค่า Firebase Auth (.env.local)');
  }
  try {
    const provider = new GoogleAuthProvider();
    const cred = await signInWithPopup(auth, provider);
    return await resolveFirebaseUserSession(cred.user, staff);
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }
}

export async function loginAsAdmin(
  username: string,
  password: string,
  overrideCred: AdminCredential | null
): Promise<AuthSession> {
  const userNorm = username.trim().toLowerCase();
  const allowedIds = ['admin', 'sysadmin', 'admin@ptn.ac.th', 'sysadmin@ptn.ac.th'];
  if (!allowedIds.includes(userNorm)) {
    throw new Error('ชื่อผู้ใช้แอดมินไม่ถูกต้อง (ใช้ "admin")');
  }

  const activeCred = overrideCred || getEnvAdminCredential();
  if (!activeCred) {
    throw new Error('ยังไม่ได้ตั้งค่าแฮชรหัสผ่าน Admin ในระบบ (.env.local)');
  }

  const ok = await verifyPassword(password, activeCred.salt, activeCred.hash);
  if (!ok) {
    throw new Error('รหัสผ่าน Admin ไม่ถูกต้อง');
  }

  return {
    mode: 'school',
    email: 'admin@ptn.ac.th',
    displayName: 'ผู้ดูแลระบบ (Admin)',
    role: 'sysadmin',
    isAdmin: true,
  };
}

export async function loginAsExecutive(
  username: string,
  password: string,
  overrideCred?: AdminCredential | null
): Promise<AuthSession> {
  const userNorm = username.trim().toLowerCase();
  const allowedIds = ['boss', 'boss@ptn.ac.th'];
  if (!allowedIds.includes(userNorm)) {
    throw new Error('ชื่อผู้ใช้ผู้บริหารไม่ถูกต้อง (ใช้ "Boss")');
  }

  const activeCred = overrideCred || getEnvExecutiveCredential();
  if (!activeCred) {
    throw new Error('ยังไม่ได้ตั้งค่าแฮชรหัสผ่านผู้บริหารในระบบ (.env.local)');
  }

  const ok = await verifyPassword(password, activeCred.salt, activeCred.hash);
  if (!ok) {
    throw new Error('รหัสผ่านผู้บริหารไม่ถูกต้อง');
  }

  return {
    mode: 'school',
    email: 'boss@ptn.ac.th',
    displayName: 'ผู้บริหารโรงเรียน (Boss)',
    role: 'admin',
    isAdmin: true,
  };
}

export async function loginAsStaff(
  identifier: string,
  password: string,
  staff: TeacherStaff[]
): Promise<AuthSession> {
  const q = identifier.trim().toLowerCase();
  if (!q || !password) {
    throw new Error('กรุณากรอกอีเมล/รหัสบัญชี และรหัสผ่าน');
  }

  // Match strictly by unique email or staff id (never by non-unique display name)
  const member = staff.find(
    (s) => s.email.toLowerCase() === q || s.id.toLowerCase() === q
  );
  if (!member) {
    throw new Error('ไม่พบบัญชีบุคลากรนี้ในระบบ');
  }
  if (!member.active) {
    throw new Error('บัญชีนี้ถูกปิดการใช้งานชั่วคราว กรุณาติดต่อ Admin');
  }
  if (!member.passwordHash || !member.passwordSalt) {
    throw new Error('บัญชีนี้ยังไม่ได้รับการกำหนดรหัสผ่าน กรุณาให้ Admin กำหนดรหัสผ่านก่อน');
  }

  const ok = await verifyPassword(password, member.passwordSalt, member.passwordHash);
  if (!ok) {
    throw new Error('รหัสผ่านไม่ถูกต้อง');
  }

  const role = mapStaffRoleToAppRole(member.staffRole);
  return {
    mode: 'school',
    email: member.email || undefined,
    displayName: member.name,
    role,
    isAdmin: role === 'sysadmin' || role === 'admin',
    staffId: member.id,
    allowedRooms: member.rooms,
  };
}

export async function loginAsStudentOrParent(
  kind: 'student' | 'parent',
  studentCode: string,
  password: string,
  students: Student[]
): Promise<AuthSession> {
  const code = studentCode.trim();
  if (!code || !password) {
    throw new Error('กรุณากรอกรหัสนักเรียนและรหัสผ่าน');
  }

  const student = students.find((s) => s.code === code);
  if (!student) {
    throw new Error('ไม่พบรหัสนักเรียนนี้ในระบบ');
  }

  const hash = kind === 'student' ? student.studentPasswordHash : student.parentPasswordHash;
  const salt = kind === 'student' ? student.studentPasswordSalt : student.parentPasswordSalt;

  if (!hash || !salt) {
    throw new Error(
      `บัญชี${kind === 'student' ? 'นักเรียน' : 'ผู้ปกครอง'}นี้ยังไม่ได้กำหนดรหัสผ่าน กรุณาติดต่อ Admin เพื่อรับรหัสผ่าน`
    );
  }

  const ok = await verifyPassword(password, salt, hash);
  if (!ok) {
    throw new Error('รหัสผ่านไม่ถูกต้อง');
  }

  return {
    mode: 'school',
    displayName:
      kind === 'student' ? `${student.name} (${student.room})` : `ผู้ปกครองของ ${student.name}`,
    role: kind,
    studentCode: student.code,
  };
}

export async function logoutFirebase(): Promise<void> {
  if (isFirebaseConfigured && auth) {
    await signOut(auth).catch(() => {});
  }
}

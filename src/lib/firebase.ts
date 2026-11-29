import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getAuth, Auth } from 'firebase/auth';
import {
  getFirestore,
  Firestore,
  doc,
  setDoc,
  getDocs,
  getDoc,
  collection,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getStorage, FirebaseStorage } from 'firebase/storage';
import { AuditLog, RiskConfig, SchoolProfile, Student, TeacherStaff } from '../types';
import type { AuthSession } from '../services/authService';

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || '',
};

export const isFirebaseConfigured = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId);

let app: FirebaseApp | null = null;
if (isFirebaseConfigured) {
  app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
}

export const firebaseApp: FirebaseApp | null = app;
export const auth: Auth | null = app ? getAuth(app) : null;
export const db: Firestore | null = app ? getFirestore(app) : null;
export const isFirebaseStorageEnabled = import.meta.env.VITE_ENABLE_FIREBASE_STORAGE === 'true';
export const storage: FirebaseStorage | null =
  app && isFirebaseStorageEnabled && firebaseConfig.storageBucket ? getStorage(app) : null;

export async function seedAllDataToFirestore(
  students: Student[],
  staff: TeacherStaff[],
  school: SchoolProfile,
  config: RiskConfig
): Promise<{ studentsCount: number; staffCount: number }> {
  if (!db) {
    throw new Error('Firebase ยังไม่พร้อมใช้งาน กรุณาตรวจสอบไฟล์ .env.local');
  }

  const metaBatch = writeBatch(db);
  metaBatch.set(doc(db, 'schoolProfile', 'main'), school, { merge: true });
  metaBatch.set(doc(db, 'settings', 'riskConfig'), config, { merge: true });
  staff.forEach((st) => {
    const { passwordHash: _ph, passwordSalt: _ps, ...publicStaff } = st;
    metaBatch.set(doc(db!, 'staff', st.id), publicStaff, { merge: true });
  });
  await metaBatch.commit();

  // SysAdmin seeds public academic student documents (sensitive PDPA subcollection is advisor-only per firestore.rules)
  const CHUNK_SIZE = 400;
  for (let i = 0; i < students.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = students.slice(i, i + CHUNK_SIZE);
    slice.forEach((s) => {
      const {
        screening7: _s7,
        screening9S: _s9,
        asks: _asks,
        studentPasswordHash: _sh,
        studentPasswordSalt: _ss,
        parentPasswordHash: _ph,
        parentPasswordSalt: _ps,
        ...publicAcademicData
      } = s;
      batch.set(doc(db!, 'students', s.code), publicAcademicData, { merge: true });
    });
    await batch.commit();
  }

  return { studentsCount: students.length, staffCount: staff.length };
}

function hydrateStudentDoc(raw: Student): Student {
  return {
    ...raw,
    screening7: raw.screening7 || [0, 0, 0, 0, 0, 0, 0],
    screening9S: raw.screening9S || '',
    asks: raw.asks || [],
    plans: raw.plans || [],
    visits: raw.visits || [],
    goalsDone: raw.goalsDone || {},
  };
}

export async function loadFirestoreAppData(session: AuthSession): Promise<{
  students?: Student[];
  staff?: TeacherStaff[];
  school?: SchoolProfile;
  config?: RiskConfig;
  error?: string;
}> {
  if (!db || !auth?.currentUser) return {};
  try {
    let students: Student[] | undefined;

    if (session.role === 'student' || session.role === 'parent') {
      if (session.studentCode) {
        const oneSnap = await getDoc(doc(db, 'students', session.studentCode));
        if (oneSnap.exists()) {
          students = [hydrateStudentDoc(oneSnap.data() as Student)];
        }
      }
    } else if (
      session.role === 'teacher' &&
      session.claimRole !== 'counselor' &&
      session.allowedRooms &&
      session.allowedRooms.length > 0 &&
      session.allowedRooms.length <= 10
    ) {
      const roomQuery = query(
        collection(db, 'students'),
        where('room', 'in', session.allowedRooms)
      );
      const qSnap = await getDocs(roomQuery);
      if (!qSnap.empty) {
        students = qSnap.docs.map((d) => hydrateStudentDoc(d.data() as Student));
      }
    } else if (session.isAdmin || session.claimRole === 'counselor') {
      const stuSnap = await getDocs(collection(db, 'students'));
      if (!stuSnap.empty) {
        students = stuSnap.docs.map((d) => hydrateStudentDoc(d.data() as Student));
      }
    }

    const canReadStaff = Boolean(session.isAdmin || session.role === 'teacher');
    const [staffSnap, schoolSnap, cfgSnap] = await Promise.all([
      canReadStaff ? getDocs(collection(db, 'staff')).catch(() => null) : Promise.resolve(null),
      getDoc(doc(db, 'schoolProfile', 'main')).catch(() => null),
      canReadStaff ? getDoc(doc(db, 'settings', 'riskConfig')).catch(() => null) : Promise.resolve(null),
    ]);

    const staff =
      staffSnap && !staffSnap.empty
        ? staffSnap.docs.map((d) => d.data() as TeacherStaff)
        : undefined;
    const school = schoolSnap && schoolSnap.exists() ? (schoolSnap.data() as SchoolProfile) : undefined;
    const config = cfgSnap && cfgSnap.exists() ? (cfgSnap.data() as RiskConfig) : undefined;

    return { students, staff, school, config };
  } catch {
    return { error: 'ไม่สามารถซิงก์ข้อมูลจาก Cloud Firestore ได้ (ตรวจสอบสิทธิ์หรือ Rules)' };
  }
}

export async function syncStudentToFirestore(student: Student): Promise<void> {
  if (!db || !auth?.currentUser) return;
  const {
    screening7,
    screening9S,
    asks,
    studentPasswordHash: _sh,
    studentPasswordSalt: _ss,
    parentPasswordHash: _ph,
    parentPasswordSalt: _ps,
    ...publicAcademicData
  } = student;
  await setDoc(doc(db, 'students', student.code), publicAcademicData, { merge: true });
  await setDoc(
    doc(db, 'students', student.code, 'sensitive', 'pdpa'),
    { screening7, screening9S, asks },
    { merge: true }
  ).catch(() => {
    // Expected for non-advisor roles per firestore.rules
  });
}

export async function syncAuditLogToFirestore(log: AuditLog): Promise<void> {
  if (!db || !auth?.currentUser) return;
  await setDoc(doc(db, 'auditLogs', log.id), {
    uid: auth.currentUser.uid,
    role: log.role,
    roleLabel: log.roleLabel,
    action: log.action,
    timestamp: log.timestamp,
  }).catch(() => {});
}

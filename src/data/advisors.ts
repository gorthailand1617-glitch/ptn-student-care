import { TeacherStaff } from '../types';

export interface AdvisorInfo {
  name: string;
  position: string;
}

export const ALL_SCHOOL_ROOMS = [
  'ม.1/1', 'ม.1/2', 'ม.1/3',
  'ม.2/1', 'ม.2/2', 'ม.2/3',
  'ม.3/1', 'ม.3/2', 'ม.3/3',
  'ม.4/1', 'ม.4/2', 'ม.4/3',
  'ม.5/1', 'ม.5/2', 'ม.5/3',
  'ม.6/1', 'ม.6/2', 'ม.6/3',
] as const;

/**
 * Default synthetic advisor directory covering all 18 rooms (no real PII committed to Git).
 * Real names and credentials are managed by SysAdmin inside Firestore / SysAdminView.
 */
export const ADVISOR_ORDER_DATA = {
  orderRef: 'คำสั่งโรงเรียน (โครงสร้าง 18 ห้องเรียน)',
  principal: {
    name: 'ผู้อำนวยการโรงเรียนเปรมติณสูลานนท์',
    position: 'ผู้อำนวยการสถานศึกษา',
  },
  homeroomAdvisors: Object.fromEntries(
    ALL_SCHOOL_ROOMS.map((room) => [
      room,
      [{ name: `ครูที่ปรึกษา ${room}`, position: 'ครูประจำชั้น' }],
    ])
  ) as Record<string, AdvisorInfo[]>,
};

export function getAdvisorsForRoom(room: string): AdvisorInfo[] {
  return ADVISOR_ORDER_DATA.homeroomAdvisors[room] || [{ name: `ครูที่ปรึกษา ${room}`, position: 'ครูประจำชั้น' }];
}

export function formatAdvisorsForRoom(room: string): string {
  const list = getAdvisorsForRoom(room);
  return list.map((a) => a.name).join(', ');
}

/**
 * Generates default TeacherStaff list covering all 18 rooms plus Counselor & Case Manager.
 * Note: Staff accounts have NO default password — Admin sets passwords in SysAdminView.
 */
export function buildRealStaffList(): TeacherStaff[] {
  const list: TeacherStaff[] = ALL_SCHOOL_ROOMS.map((room, idx) => ({
    id: `advisor-${idx + 1}`,
    name: `ครูที่ปรึกษา ${room}`,
    email: `teacher${idx + 1}@ptn.ac.th`,
    phone: '',
    staffRole: 'homeroom',
    rooms: [room],
    active: true,
  }));

  list.push(
    {
      id: 'counselor-1',
      name: 'งานแนะแนว รร.เปรมติณสูลานนท์',
      email: 'counselor@ptn.ac.th',
      phone: '',
      staffRole: 'counselor',
      rooms: [],
      active: true,
    },
    {
      id: 'casemanager-1',
      name: 'งานระบบดูแลช่วยเหลือนักเรียน',
      email: 'care@ptn.ac.th',
      phone: '',
      staffRole: 'case_manager',
      rooms: [],
      active: true,
    }
  );

  return list;
}

import ExcelJS from 'exceljs';
import { ImportSummary, RiskConfig, SchoolProfile, Student } from '../types';
import { getEffectiveRisk, getGraduationCriteria, RISK_LABELS } from './riskEngine';
import { formatAdvisorsForRoom, getAdvisorsForRoom } from '../data/advisors';

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeSpreadsheetCell(value: unknown): string | number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  const str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function escapeCsvField(value: unknown): string {
  const safe = String(sanitizeSpreadsheetCell(value));
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openHtmlReportWindow(html: string) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer,width=940,height=740');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function cellValueToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('');
    }
    if ('result' in val && val.result !== undefined) {
      return String(val.result);
    }
    if ('text' in val && val.text !== undefined) {
      return String(val.text);
    }
  }
  return String(val);
}

export function normalizeRoomName(sheetName: string): string {
  const trimmed = sheetName.trim();
  const match = trimmed.match(/^(ม\.\d+)[- ](\d+)$/);
  if (match) return `${match[1]}/${match[2]}`;
  return trimmed;
}

function buildDefaultStudentRecord(no: number, code: string, name: string, room: string): Student {
  const isTransition = room.startsWith('ม.1/') || room.startsWith('ม.4/') ? 1 : 0;
  const creditsReq = room.startsWith('ม.6/') ? 81 : room.startsWith('ม.3/') ? 77 : 41;
  const creditsEarned = Math.max(12, creditsReq - 6);

  return {
    id: code,
    no,
    code,
    name,
    room,
    advisor: formatAdvisorsForRoom(room),
    advisors: getAdvisorsForRoom(room),
    tel4: code.slice(-4).padStart(4, '0'),
    creditsEarned,
    creditsRequired: creditsReq,
    attendancePct: 94,
    lowAttendanceSubjects: 0,
    owedSubjects: 0,
    activitiesPassed: 3,
    readingWriting: 'ผ่าน',
    hasEquitySupport: 0,
    isTransitionGrade: isTransition,
    history: ['g', 'g', 'g'],
    prevTermOutcome: 0,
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
}

export async function parseSchoolRosterWorkbook(
  buffer: ArrayBuffer,
  existingStudents: Student[]
): Promise<{ students: Student[]; summary: ImportSummary }> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const map = new Map<string, Student>();
  existingStudents.forEach((s) => map.set(s.code, { ...s }));

  let added = 0;
  let updated = 0;
  let skipped = 0;
  const roomsImported = new Set<string>();
  const errors: string[] = [];

  workbook.worksheets.forEach((sheet) => {
    const cleanSheet = sheet.name.trim();
    if (cleanSheet === 'รวม' || cleanSheet.toLowerCase().includes('summary')) {
      return;
    }

    const rows: string[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const vals: string[] = [];
      for (let col = 1; col <= Math.max(3, row.cellCount); col++) {
        vals.push(cellValueToString(row.getCell(col).value).trim());
      }
      rows.push(vals);
    });

    const roomName = normalizeRoomName(cleanSheet);
    let sheetFound = false;

    let startRow = 4;
    for (let r = 0; r < Math.min(8, rows.length); r++) {
      const rowText = (rows[r] || []).join(' ');
      if (rowText.includes('เลขประจำตัว') || rowText.includes('ชื่อ')) {
        startRow = r + 1;
        break;
      }
    }

    for (let r = startRow; r < rows.length; r++) {
      const row = rows[r];
      if (!row || row.length < 3) continue;

      const noVal = Number(row[0] ?? '');
      const code = (row[1] ?? '').replace(/\.0$/, '');
      const fullName = (row[2] ?? '').replace(/\s+/g, ' ').trim();

      if (!code || !fullName || !/^\d{3,}$/.test(code)) {
        if (code || fullName) skipped++;
        continue;
      }

      sheetFound = true;
      const existing = map.get(code);
      if (existing) {
        existing.no = Number.isFinite(noVal) && noVal > 0 ? noVal : existing.no;
        existing.name = fullName;
        existing.room = roomName;
        existing.advisor = formatAdvisorsForRoom(roomName);
        existing.advisors = getAdvisorsForRoom(roomName);
        map.set(code, existing);
        updated++;
      } else {
        const fresh = buildDefaultStudentRecord(
          Number.isFinite(noVal) && noVal > 0 ? noVal : 0,
          code,
          fullName,
          roomName
        );
        map.set(code, fresh);
        added++;
      }
    }

    if (sheetFound) {
      roomsImported.add(roomName);
    }
  });

  return {
    students: Array.from(map.values()),
    summary: {
      added,
      updated,
      skipped,
      rooms: Array.from(roomsImported).sort(),
      errors,
    },
  };
}

export function parseWeeklyAcademicCSV(
  text: string,
  existingStudents: Student[]
): { students: Student[]; summary: ImportSummary } {
  const map = new Map<string, Student>();
  existingStudents.forEach((s) => map.set(s.code, { ...s }));

  let added = 0;
  let updated = 0;
  let skipped = 0;
  const rooms = new Set<string>();
  const errors: string[] = [];

  const lines = text.split(/\r?\n/);
  lines.forEach((line, idx) => {
    if (!line.trim()) return;
    const cols = line.split(/\t|,/).map((x) => x.trim());
    if (idx === 0 && isNaN(Number(cols[3]))) return;

    if (cols.length < 12) {
      errors.push(`แถว ${idx + 1}: มี ${cols.length} คอลัมน์ (ต้องมี 12 คอลัมน์)`);
      skipped++;
      return;
    }

    const [code, name, room, attStr, crEarnStr, crReqStr, oweStr, lowStr, actStr, rw, supStr, trStr] = cols;
    const att = Number(attStr);
    const crEarn = Number(crEarnStr);
    const crReq = Number(crReqStr);
    const owe = Number(oweStr);
    const low = Number(lowStr);
    const act = Number(actStr);
    const sup = Number(supStr);
    const tr = Number(trStr);

    const rowErrors: string[] = [];
    if (!code || !/^[A-Za-z0-9_-]{3,32}$/.test(code)) rowErrors.push('รหัสนักเรียนไม่ถูกต้อง');
    if (!name) rowErrors.push('ไม่มีชื่อ');
    if (!room) rowErrors.push('ไม่มีห้อง');
    if (!Number.isFinite(att) || att < 0 || att > 100) rowErrors.push('เวลาเรียนต้อง 0-100');
    if (!Number.isFinite(crEarn) || !Number.isFinite(crReq) || crEarn < 0 || crReq <= 0 || crEarn > crReq) {
      rowErrors.push('หน่วยกิตไม่ถูกต้อง');
    }
    if (!Number.isFinite(owe) || owe < 0) rowErrors.push('จำนวนวิชาค้างต้อง ≥ 0');
    if (!Number.isFinite(low) || low < 0) rowErrors.push('จำนวนวิชาเวลาเรียนต่ำต้อง ≥ 0');
    if (!Number.isFinite(act) || act < 0 || act > 3) rowErrors.push('กิจกรรมต้อง 0-3');
    if (rw !== 'ผ่าน' && rw !== 'ปรับปรุง') rowErrors.push('อ่านคิดเขียนต้องเป็น ผ่าน หรือ ปรับปรุง');
    if (sup !== 0 && sup !== 1) rowErrors.push('สิทธิ์สนับสนุนต้องเป็น 0 หรือ 1');
    if (tr !== 0 && tr !== 1) rowErrors.push('รอยต่อชั้นต้องเป็น 0 หรือ 1');

    if (rowErrors.length > 0) {
      errors.push(`แถว ${idx + 1}: ${rowErrors.join(', ')}`);
      skipped++;
      return;
    }

    const existing = map.get(code);
    if (existing) {
      existing.name = name;
      existing.room = room;
      existing.attendancePct = att;
      existing.creditsEarned = crEarn;
      existing.creditsRequired = crReq;
      existing.owedSubjects = owe;
      existing.lowAttendanceSubjects = low;
      existing.activitiesPassed = act;
      existing.readingWriting = rw as 'ผ่าน' | 'ปรับปรุง';
      existing.hasEquitySupport = sup;
      existing.isTransitionGrade = tr;
      map.set(code, existing);
      updated++;
    } else {
      const fresh = buildDefaultStudentRecord(0, code, name, room);
      fresh.attendancePct = att;
      fresh.creditsEarned = crEarn;
      fresh.creditsRequired = crReq;
      fresh.owedSubjects = owe;
      fresh.lowAttendanceSubjects = low;
      fresh.activitiesPassed = act;
      fresh.readingWriting = rw as 'ผ่าน' | 'ปรับปรุง';
      fresh.hasEquitySupport = sup;
      fresh.isTransitionGrade = tr;
      map.set(code, fresh);
      added++;
    }
    rooms.add(room);
  });

  return {
    students: Array.from(map.values()),
    summary: {
      added,
      updated,
      skipped,
      rooms: Array.from(rooms).sort(),
      errors,
    },
  };
}

export const WEEKLY_CSV_HEADER =
  'รหัส,ชื่อ,ห้อง,เวลาเรียน%,หน่วยกิตผ่าน,หน่วยกิตทั้งหมด,วิชาค้าง,วิชาเวลาต่ำกว่าเกณฑ์,กิจกรรม(0-3),อ่านคิดเขียน(ผ่าน/ปรับปรุง),สิทธิ์สนับสนุน(0/1),รอยต่อชั้น(0/1)';

/**
 * 1-Click Download 12-Column Weekly Update Excel Template (SGS/ปพ.5 compatible)
 */
export async function downloadWeeklyTemplateExcel(sampleStudent?: Student) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('WeeklyUpdateTemplate');
  ws.addRow([
    'รหัส',
    'ชื่อ',
    'ห้อง',
    'เวลาเรียน%',
    'หน่วยกิตผ่าน',
    'หน่วยกิตทั้งหมด',
    'วิชาค้าง',
    'วิชาเวลาต่ำกว่าเกณฑ์',
    'กิจกรรม(0-3)',
    'อ่านคิดเขียน(ผ่าน/ปรับปรุง)',
    'สิทธิ์สนับสนุน(0/1)',
    'รอยต่อชั้น(0/1)',
  ]);
  ws.addRow([
    sanitizeSpreadsheetCell(sampleStudent?.code || '90001'),
    sanitizeSpreadsheetCell(sampleStudent?.name || 'นักเรียนตัวอย่าง ม.1/1-1'),
    sanitizeSpreadsheetCell(sampleStudent?.room || 'ม.1/1'),
    85,
    36,
    41,
    1,
    0,
    3,
    'ผ่าน',
    0,
    1,
  ]);

  const buffer = await wb.xlsx.writeBuffer();
  triggerBlobDownload(
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'PTN-Weekly-Update-Template-12Col.xlsx'
  );
}

export async function exportStudentsToExcel(students: Student[], cfg: RiskConfig) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('PTN-Student-Care');

  ws.addRow([
    'ห้อง',
    'เลขที่',
    'เลขประจำตัวนักเรียน',
    'ชื่อ - สกุล',
    'ครูที่ปรึกษา',
    'ระดับความเสี่ยง',
    'ผ่านเกณฑ์จบ (จาก 5)',
    'เวลาเรียน (%)',
    'หน่วยกิตสะสม',
    'วิชาค้าง',
    'วิชาเวลาไม่ถึงเกณฑ์',
    'กิจกรรมผ่าน',
    'อ่านคิดเขียน',
    'จำนวนแผนช่วยเหลือ',
  ]);

  students.forEach((s) => {
    const risk = getEffectiveRisk(s, cfg);
    const crit = getGraduationCriteria(s, cfg);
    ws.addRow([
      sanitizeSpreadsheetCell(s.room),
      s.no,
      sanitizeSpreadsheetCell(s.code),
      sanitizeSpreadsheetCell(s.name),
      sanitizeSpreadsheetCell(s.advisor),
      sanitizeSpreadsheetCell(RISK_LABELS[risk]),
      crit.passedCount,
      s.attendancePct,
      sanitizeSpreadsheetCell(`${s.creditsEarned}/${s.creditsRequired}`),
      s.owedSubjects,
      s.lowAttendanceSubjects,
      sanitizeSpreadsheetCell(`${s.activitiesPassed}/3`),
      sanitizeSpreadsheetCell(s.readingWriting),
      s.plans.length,
    ]);
  });

  const buffer = await wb.xlsx.writeBuffer();
  triggerBlobDownload(
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `PTN-Student-Care-Report-${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

/**
 * Generates an official Thai school report HTML for clean printing / Save as PDF
 * with strict HTML escaping and Blob URL isolation (no document.write).
 */
export function openOfficialPrintReport(
  students: Student[],
  cfg: RiskConfig,
  school: SchoolProfile
) {
  const counts = { g: 0, y: 0, r: 0 };
  const byGrade: Record<string, { g: number; y: number; r: number; total: number }> = {};
  let passedAll5 = 0;

  students.forEach((s) => {
    const rk = getEffectiveRisk(s, cfg);
    counts[rk]++;
    if (getGraduationCriteria(s, cfg).passedCount === 5) passedAll5++;
    const grade = s.room.split('/')[0] || 'อื่นๆ';
    if (!byGrade[grade]) byGrade[grade] = { g: 0, y: 0, r: 0, total: 0 };
    byGrade[grade][rk]++;
    byGrade[grade].total++;
  });

  const todayThai = new Date().toLocaleDateString('th-TH', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const rowsHtml = Object.keys(byGrade)
    .sort((a, b) => a.localeCompare(b, 'th'))
    .map(
      (g) => `
      <tr>
        <td style="text-align:center">${escapeHtml(g)}</td>
        <td style="text-align:center">${byGrade[g].total}</td>
        <td style="text-align:center;color:#1b6b45;font-weight:600">${byGrade[g].g}</td>
        <td style="text-align:center;color:#a16207;font-weight:600">${byGrade[g].y}</td>
        <td style="text-align:center;color:#be123c;font-weight:600">${byGrade[g].r}</td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>รายงานสรุป PTN-Student-Care</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Thai:wght@400;600;700&display=swap" rel="stylesheet">
<style>
  body { font-family: 'IBM Plex Sans Thai', sans-serif; color: #1e293b; padding: 28px 36px; line-height: 1.6; }
  .header { text-align: center; border-bottom: 2px solid #2B3E50; padding-bottom: 12px; margin-bottom: 20px; }
  h1 { font-size: 20px; margin: 0; color: #2B3E50; }
  h2 { font-size: 15px; margin: 4px 0 0; font-weight: 600; color: #475569; }
  .meta { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 16px; }
  .kpi { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 20px; }
  .kpi div { border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px; text-align: center; }
  .kpi b { display: block; font-size: 22px; color: #2B3E50; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
  th, td { border: 1px solid #94a3b8; padding: 8px; }
  th { background: #e2e8f0; color: #1e293b; }
  .sig { margin-top: 48px; display: flex; justify-content: flex-end; }
  .sig-box { text-align: center; width: 260px; font-size: 13px; }
  .footer { margin-top: 32px; font-size: 11px; color: #64748b; text-align: center; border-top: 1px dashed #cbd5e1; padding-top: 8px; }
  @media print { .no-print { display: none; } }
</style>
</head>
<body>
  <div class="no-print" style="text-align:right;margin-bottom:12px;font-size:12px;color:#475569;">
    กด <b>Ctrl+P</b> (Windows) หรือ <b>⌘+P</b> (Mac) เพื่อพิมพ์ / บันทึกเป็น PDF
  </div>
  <div class="header">
    <h1>รายงานสรุปผลการดูแลช่วยเหลือและติดตามความพร้อมจบการศึกษา</h1>
    <h2>${escapeHtml(school.schoolName)} ${escapeHtml(school.affiliation)}</h2>
  </div>
  <div class="meta">
    <span>ภาคเรียนที่ ${escapeHtml(school.term)} ปีการศึกษา ${escapeHtml(school.academicYear)}</span>
    <span>วันที่ออกรายงาน: ${escapeHtml(todayThai)}</span>
  </div>
  <div class="kpi">
    <div><span>นักเรียนทั้งหมด</span><b>${students.length} คน</b></div>
    <div><span>ผ่านเกณฑ์ครบ 5 ข้อ</span><b>${passedAll5} คน</b></div>
    <div><span>เฝ้าระวัง</span><b style="color:#a16207">${counts.y} คน</b></div>
    <div><span>เสี่ยงสูง (เร่งด่วน)</span><b style="color:#be123c">${counts.r} คน</b></div>
  </div>
  <h3 style="font-size:15px;margin:12px 0 4px;">ตารางสรุปสถานะนักเรียนแยกตามระดับชั้น</h3>
  <table>
    <thead>
      <tr>
        <th>ระดับชั้น</th>
        <th>จำนวนทั้งหมด</th>
        <th>ปกติ</th>
        <th>เฝ้าระวัง</th>
        <th>เสี่ยงสูง</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="sig">
    <div class="sig-box">
      <p>ลงชื่อ .......................................................</p>
      <p>(${escapeHtml(school.directorName)})</p>
      <p>${escapeHtml(school.directorTitle)}</p>
    </div>
  </div>
  <div class="footer">ออกรายงานโดยระบบ PTN-Student-Care · Dev By Kru.gorthailand</div>
</body>
</html>`;

  openHtmlReportWindow(html);
}

/**
 * Generates an official PDPA-safe Individual Student Care Report (printable / Save as PDF)
 * Never includes raw sensitive screening text or private student asks.
 */
export function openIndividualStudentPdfReport(
  student: Student,
  cfg: RiskConfig,
  school: SchoolProfile,
  careTimeline: { date: string; actor: string; action: string; detail: string; status: string }[],
  hasSensitiveCare: boolean,
  caseManagerName?: string
) {
  const risk = getEffectiveRisk(student, cfg);
  const { criteria, passedCount } = getGraduationCriteria(student, cfg);
  const todayThai = new Date().toLocaleDateString('th-TH', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const criteriaRows = criteria
    .map(
      (c) => `<tr><td>${escapeHtml(c.label)}</td><td style="text-align:center;font-weight:600;color:${c.passed ? '#1b6b45' : '#be123c'}">${c.passed ? '✓ ผ่าน' : 'ยังไม่ผ่าน'}</td></tr>`
    )
    .join('');

  const timelineRows = careTimeline.length
    ? careTimeline
        .map(
          (t) => `
      <tr>
        <td style="white-space:nowrap">${escapeHtml(t.date)}</td>
        <td><b>${escapeHtml(t.actor)}</b></td>
        <td>${escapeHtml(t.action)}</td>
        <td>${escapeHtml(t.detail)}</td>
        <td style="text-align:center;font-weight:600">${escapeHtml(t.status)}</td>
      </tr>`
        )
        .join('')
    : `<tr><td colspan="5" style="text-align:center;color:#64748b">ยังไม่มีประวัติการดำเนินการช่วยเหลือ</td></tr>`;

  const html = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>รายงานประวัติการช่วยเหลือนักเรียนรายบุคคล - ${escapeHtml(student.code)}</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Thai:wght@400;600;700&display=swap" rel="stylesheet">
<style>
  body { font-family: 'IBM Plex Sans Thai', sans-serif; color: #1e293b; padding: 26px 34px; line-height: 1.55; }
  .header { text-align: center; border-bottom: 2px solid #2B3E50; padding-bottom: 10px; margin-bottom: 16px; }
  h1 { font-size: 18px; margin: 0; color: #2B3E50; }
  h2 { font-size: 14px; margin: 4px 0 0; font-weight: 600; color: #475569; }
  .box { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px 16px; margin-bottom: 14px; font-size: 13px; }
  .pdpa { background: #fef3c7; border: 1px solid #f59e0b; border-radius: 8px; padding: 8px 12px; font-size: 12px; color: #92400e; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 16px; font-size: 12.5px; }
  th, td { border: 1px solid #94a3b8; padding: 7px 8px; vertical-align: top; }
  th { background: #e2e8f0; color: #1e293b; }
  .sig { margin-top: 36px; display: flex; justify-content: space-between; font-size: 13px; }
  .sig-col { text-align: center; width: 45%; }
  .footer { margin-top: 28px; font-size: 11px; color: #64748b; text-align: center; border-top: 1px dashed #cbd5e1; padding-top: 8px; }
  @media print { .no-print { display: none; } }
</style>
</head>
<body>
  <div class="no-print" style="text-align:right;margin-bottom:10px;font-size:12px;color:#475569;">
    กด <b>Ctrl+P</b> (Windows) หรือ <b>⌘+P</b> (Mac) เพื่อพิมพ์ / บันทึกเป็น PDF
  </div>
  <div class="header">
    <h1>รายงานประวัติการดูแลช่วยเหลือนักเรียนรายบุคคล (PTN-Student-Care)</h1>
    <h2>${escapeHtml(school.schoolName)} ${escapeHtml(school.affiliation)} · ภาคเรียนที่ ${escapeHtml(school.term)}/${escapeHtml(school.academicYear)}</h2>
  </div>
  <div class="box">
    <b>ชื่อ - สกุล:</b> ${escapeHtml(student.name)} &nbsp;|&nbsp; <b>รหัสนักเรียน:</b> ${escapeHtml(student.code)} &nbsp;|&nbsp; <b>ห้องเรียน:</b> ${escapeHtml(student.room)}<br/>
    <b>ครูที่ปรึกษา:</b> ${escapeHtml(student.advisor)} &nbsp;|&nbsp; <b>สถานะปัจจุบัน:</b> ${escapeHtml(RISK_LABELS[risk])} &nbsp;|&nbsp; <b>เกณฑ์การจบ:</b> ผ่าน ${passedCount}/5 ข้อ (หน่วยกิต ${student.creditsEarned}/${student.creditsRequired})<br/>
    <b>วันที่ออกรายงาน:</b> ${escapeHtml(todayThai)}
  </div>
  ${
    hasSensitiveCare
      ? `<div class="pdpa">🔒 มีการดูแลด้านจิตใจ/สวัสดิภาพโดย ${escapeHtml(caseManagerName || student.advisor)} (สงวนสิทธิ์รายละเอียดตาม พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล PDPA)</div>`
      : ''
  }
  <h3 style="font-size:14px;margin:0 0 4px;">1. สถานะเกณฑ์ความพร้อมจบการศึกษา (5 ข้อ)</h3>
  <table>
    <thead><tr><th>เกณฑ์การจบ</th><th style="width:120px">สถานะ</th></tr></thead>
    <tbody>${criteriaRows}</tbody>
  </table>
  <h3 style="font-size:14px;margin:0 0 4px;">2. ไทม์ไลน์การช่วยเหลือ (ใคร / อะไร / ยังไง)</h3>
  <table>
    <thead>
      <tr>
        <th style="width:90px">วันที่</th>
        <th style="width:130px">ใคร (ผู้ดำเนินการ)</th>
        <th style="width:150px">อะไร (การดำเนินการ)</th>
        <th>ยังไง (รายละเอียด/ผลลัพธ์)</th>
        <th style="width:105px">สถานะ</th>
      </tr>
    </thead>
    <tbody>${timelineRows}</tbody>
  </table>
  <div class="sig">
    <div class="sig-col">
      <p>ลงชื่อ .......................................................</p>
      <p>(${escapeHtml(student.advisor)})</p>
      <p>ครูที่ปรึกษา / ผู้รายงาน</p>
    </div>
    <div class="sig-col">
      <p>ลงชื่อ .......................................................</p>
      <p>(${escapeHtml(school.directorName)})</p>
      <p>${escapeHtml(school.directorTitle)}</p>
    </div>
  </div>
  <div class="footer">เอกสารราชการจากระบบ PTN-Student-Care (สงวนสิทธิ์ข้อมูลอ่อนไหวตาม PDPA) · Dev By Kru.gorthailand</div>
</body>
</html>`;

  openHtmlReportWindow(html);
}

/**
 * Parses first 5 rows of weekly CSV/SGS text for Import Preview before committing.
 */
export function previewWeeklyCsvRows(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .slice(0, 6)
    .map((line) => line.split(/\t|,/).map((c) => c.trim()));
}

/**
 * Exports De-identified / Anonymized Research Dataset (CSV, UTF-8 BOM for Excel/SPSS/R/Python)
 * Strips all PII (names, student codes, phone numbers, sensitive text) to comply with PDPA.
 */
export function exportAnonymizedResearchCsv(students: Student[], cfg: RiskConfig) {
  const header = [
    'anon_id',
    'grade_level',
    'attendance_pct',
    'credits_ratio',
    'owed_subjects',
    'low_att_subjects',
    'activities_passed',
    'reading_writing_pass',
    'equity_support',
    'transition_grade',
    'criteria_passed_of_5',
    'risk_level',
    'plans_count',
    'plans_done',
    'recovered_from_initial',
    'cohort_snapshots_count',
  ];

  const rows = students.map((s, idx) => {
    const anonId = `PTN-ANON-${String(idx + 1).padStart(4, '0')}`;
    const grade = s.room.split('/')[0] || 'NA';
    const rk = getEffectiveRisk(s, cfg);
    const crit = getGraduationCriteria(s, cfg).passedCount;
    const creditsRatio = (s.creditsEarned / Math.max(1, s.creditsRequired)).toFixed(3);
    const plansDone = s.plans.filter((p) => p.done).length;
    const recovered = s.history[0] && s.history[0] !== 'g' && rk === 'g' ? 1 : 0;

    return [
      anonId,
      grade,
      s.attendancePct,
      creditsRatio,
      s.owedSubjects,
      s.lowAttendanceSubjects,
      s.activitiesPassed,
      s.readingWriting === 'ผ่าน' ? 1 : 0,
      s.hasEquitySupport,
      s.isTransitionGrade,
      crit,
      rk,
      s.plans.length,
      plansDone,
      recovered,
      s.cohortSnapshots?.length || 0,
    ]
      .map(escapeCsvField)
      .join(',');
  });

  const csvContent = '\uFEFF' + [header.map(escapeCsvField).join(','), ...rows].join('\n');
  triggerBlobDownload(
    new Blob([csvContent], { type: 'text/csv;charset=utf-8;' }),
    `PTN-Research-Anonymized-${new Date().toISOString().slice(0, 10)}.csv`
  );
}

export interface StudentPasswordImportEntry {
  code: string;
  studentPassword?: string;
  parentPassword?: string;
  rowNumber: number;
}

export interface StudentPasswordParseResult {
  entries: StudentPasswordImportEntry[];
  blankRows: number;
  errors: string[];
}

function sortStudentsForExport(students: Student[]): Student[] {
  return [...students].sort((a, b) => {
    const r = a.room.localeCompare(b.room, 'th');
    if (r !== 0) return r;
    if (a.no !== b.no) return a.no - b.no;
    return a.code.localeCompare(b.code);
  });
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

const PASSWORD_EXPORT_HEADERS = [
  'เลขประจำตัว',
  'ชื่อ - สกุล',
  'ห้อง',
  'สถานะรหัส นร.',
  'สถานะรหัส ผปค.',
  'รหัสผ่านนักเรียนใหม่ (≥6 ตัว)',
  'รหัสผ่านผู้ปกครองใหม่ (≥6 ตัว)',
];

/**
 * Exports a student & parent password template Excel (.xlsx) workbook sorted by room and number.
 */
export async function exportStudentPasswordTemplateExcel(
  students: Student[],
  prefilled?: Record<string, { studentPassword?: string; parentPassword?: string }>,
  filename?: string
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('StudentPasswords');

  const headerRow = ws.addRow(PASSWORD_EXPORT_HEADERS);
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FF2B3E50' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE6EEF2' },
    };
  });

  ws.columns = [
    { width: 16, style: { numFmt: '@' } },
    { width: 28 },
    { width: 12 },
    { width: 16 },
    { width: 16 },
    { width: 28, style: { numFmt: '@' } },
    { width: 28, style: { numFmt: '@' } },
  ];

  const sorted = sortStudentsForExport(students);
  sorted.forEach((s) => {
    const hasStuPw = Boolean(s.studentPasswordHash && s.studentPasswordSalt);
    const hasParPw = Boolean(s.parentPasswordHash && s.parentPasswordSalt);
    const extra = prefilled?.[s.code];
    const row = ws.addRow([
      sanitizeSpreadsheetCell(s.code),
      sanitizeSpreadsheetCell(s.name),
      sanitizeSpreadsheetCell(s.room),
      hasStuPw ? 'ตั้งแล้ว' : 'ยังไม่ตั้ง',
      hasParPw ? 'ตั้งแล้ว' : 'ยังไม่ตั้ง',
      sanitizeSpreadsheetCell(extra?.studentPassword || ''),
      sanitizeSpreadsheetCell(extra?.parentPassword || ''),
    ]);
    row.getCell(1).numFmt = '@';
    row.getCell(6).numFmt = '@';
    row.getCell(7).numFmt = '@';
  });

  const buffer = await wb.xlsx.writeBuffer();
  const outName = filename || `PTN-Student-Password-Template-${new Date().toISOString().slice(0, 10)}.xlsx`;
  triggerBlobDownload(
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    outName
  );
}

/**
 * Exports the student & parent password template as UTF-8 BOM CSV.
 */
export function exportStudentPasswordTemplateCsv(students: Student[]) {
  const sorted = sortStudentsForExport(students);
  const rows = sorted.map((s) => {
    const hasStuPw = Boolean(s.studentPasswordHash && s.studentPasswordSalt);
    const hasParPw = Boolean(s.parentPasswordHash && s.parentPasswordSalt);
    return [
      s.code,
      s.name,
      s.room,
      hasStuPw ? 'ตั้งแล้ว' : 'ยังไม่ตั้ง',
      hasParPw ? 'ตั้งแล้ว' : 'ยังไม่ตั้ง',
      '',
      '',
    ]
      .map(escapeCsvField)
      .join(',');
  });

  const csvContent = '\uFEFF' + [PASSWORD_EXPORT_HEADERS.map(escapeCsvField).join(','), ...rows].join('\n');
  triggerBlobDownload(
    new Blob([csvContent], { type: 'text/csv;charset=utf-8;' }),
    `PTN-Student-Password-Template-${new Date().toISOString().slice(0, 10)}.csv`
  );
}

/**
 * Parses an imported .xlsx or .csv file containing student/parent passwords.
 */
export async function parseStudentPasswordFile(file: File): Promise<StudentPasswordParseResult> {
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('ไฟล์มีขนาดใหญ่เกิน 5 MB กรุณาแบ่งไฟล์ก่อนนำเข้า');
  }

  const lowerName = file.name.toLowerCase();
  const rawRows: string[][] = [];

  if (lowerName.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const sheet = wb.worksheets[0];
    if (!sheet) {
      throw new Error('ไม่พบชีตข้อมูลในไฟล์ Excel');
    }
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const cols: string[] = [];
      const maxCol = Math.max(7, row.cellCount);
      for (let c = 1; c <= maxCol; c++) {
        cols.push(cellValueToString(row.getCell(c).value).trim());
      }
      rawRows.push(cols);
    });
  } else if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
    const text = (await file.text()).replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) {
      throw new Error('ไม่พบข้อมูลในไฟล์ CSV');
    }
    const firstLine = lines[0];
    const delimiter = firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
    lines.forEach((line) => rawRows.push(parseCsvLine(line, delimiter)));
  } else {
    throw new Error('รองรับเฉพาะไฟล์ .xlsx หรือ .csv เท่านั้น');
  }

  if (rawRows.length === 0) {
    throw new Error('ไม่พบแถวข้อมูลในไฟล์ที่นำเข้า');
  }

  const firstRow = rawRows[0].map((v) => v.toLowerCase().trim());
  const looksLikeHeader = firstRow.some(
    (h) =>
      h.includes('เลขประจำตัว') ||
      h.includes('รหัสนักเรียน') ||
      h.includes('รหัสผ่าน') ||
      h === 'code' ||
      h.includes('password')
  );

  let codeIdx = 0;
  let stuPwIdx = firstRow.length >= 6 ? 5 : 1;
  let parPwIdx = firstRow.length >= 7 ? 6 : 2;
  let startRow = 0;

  if (looksLikeHeader) {
    startRow = 1;
    const foundCode = firstRow.findIndex(
      (h) => h.includes('เลขประจำตัว') || h.includes('รหัสนักเรียน') || h === 'รหัส' || h === 'code'
    );
    const foundStu = firstRow.findIndex(
      (h) => h.includes('รหัสผ่านนักเรียน') || h.includes('student_password') || h.includes('studentpassword')
    );
    const foundPar = firstRow.findIndex(
      (h) => h.includes('รหัสผ่านผู้ปกครอง') || h.includes('parent_password') || h.includes('parentpassword')
    );
    if (foundCode !== -1) codeIdx = foundCode;
    if (foundStu !== -1) stuPwIdx = foundStu;
    if (foundPar !== -1) parPwIdx = foundPar;
  }

  const entries: StudentPasswordImportEntry[] = [];
  const errors: string[] = [];
  let blankRows = 0;

  for (let i = startRow; i < rawRows.length; i++) {
    const cols = rawRows[i];
    const rowNumber = i + 1;
    const rawCode = (cols[codeIdx] ?? '').replace(/\.0$/, '').trim();
    const rawStuPw = (cols[stuPwIdx] ?? '').trim();
    const rawParPw = (cols[parPwIdx] ?? '').trim();

    if (!rawCode && !rawStuPw && !rawParPw) continue;

    if (!rawStuPw && !rawParPw) {
      blankRows++;
      continue;
    }

    if (!/^[A-Za-z0-9_-]{3,32}$/.test(rawCode)) {
      errors.push(`แถว ${rowNumber}: รหัสนักเรียนไม่ถูกต้อง`);
      continue;
    }

    let validStuPw: string | undefined;
    let validParPw: string | undefined;

    if (rawStuPw) {
      if (rawStuPw.length < 6 || rawStuPw.length > 128) {
        errors.push(`แถว ${rowNumber} (รหัส ${rawCode}): รหัสผ่านนักเรียนต้องมี 6–128 ตัวอักษร`);
      } else {
        validStuPw = rawStuPw;
      }
    }

    if (rawParPw) {
      if (rawParPw.length < 6 || rawParPw.length > 128) {
        errors.push(`แถว ${rowNumber} (รหัส ${rawCode}): รหัสผ่านผู้ปกครองต้องมี 6–128 ตัวอักษร`);
      } else {
        validParPw = rawParPw;
      }
    }

    if (validStuPw || validParPw) {
      entries.push({
        code: rawCode,
        studentPassword: validStuPw,
        parentPassword: validParPw,
        rowNumber,
      });
    }
  }

  return { entries, blankRows, errors };
}

/**
 * Firebase Cloud Functions (v2) — LINE Messaging API & Custom Claims for PTN-Student-Care
 * โรงเรียนเปรมติณสูลานนท์ องค์การบริหารส่วนจังหวัดขอนแก่น
 * Dev By Kru.gorthailand
 *
 * Security & PDPA Controls:
 * - Webhook verifies X-Line-Signature (HMAC-SHA256) with timingSafeEqual before processing events.
 * - Outbound push verifies Firebase Auth role, room/case ownership, Firestore parentConsent === true,
 *   and reads parentLineUserId exclusively from server-side Firestore sensitive binding.
 * - LIFF URL is derived strictly from server-configured LINE_LIFF_ID.
 */

import * as crypto from 'node:crypto';
import { onRequest, onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import * as admin from 'firebase-admin';

if (!admin.apps.length) {
  admin.initializeApp();
}

const LINE_CHANNEL_ACCESS_TOKEN = defineSecret('LINE_CHANNEL_ACCESS_TOKEN');
const LINE_CHANNEL_SECRET = defineSecret('LINE_CHANNEL_SECRET');
const ALLOWED_LIFF_ORIGIN = 'https://liff.line.me';
const ALLOWED_MESSAGE_TYPES = new Set(['consent_request', 'plan_update', 'follow_up']);
const ALLOWED_CLAIM_ROLES = new Set([
  'sysadmin',
  'admin',
  'teacher',
  'counselor',
  'case_manager',
  'student',
  'parent',
]);

export interface LineNotifyPayload {
  lineUserId: string;
  studentCode: string;
  type: 'consent_request' | 'plan_update' | 'follow_up';
  liffUrl: string;
}

export function verifyLineSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  channelSecret: string
): boolean {
  if (!signatureHeader || !channelSecret) return false;
  const expected = crypto
    .createHmac('sha256', channelSecret)
    .update(rawBody)
    .digest('base64');
  const a = Buffer.from(signatureHeader);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function buildPrivacySafeLineMessage(payload: LineNotifyPayload) {
  if (!payload.liffUrl.startsWith(ALLOWED_LIFF_ORIGIN)) {
    throw new Error('Invalid LIFF origin');
  }

  const altText =
    payload.type === 'consent_request'
      ? 'โรงเรียนเปรมติณสูลานนท์: ขออนุญาตส่งข่าวความก้าวหน้าการเรียนผ่าน LINE'
      : 'โรงเรียนเปรมติณสูลานนท์: มีข้อความใหม่เกี่ยวกับการเรียนของบุตรหลาน กรุณาเปิดอ่านในแอป';

  return {
    to: payload.lineUserId,
    messages: [
      {
        type: 'flex',
        altText,
        contents: {
          type: 'bubble',
          header: {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#2B3E50',
            contents: [
              { type: 'text', text: 'PTN-Student-Care', color: '#E6EEF2', weight: 'bold', size: 'md' },
              { type: 'text', text: 'โรงเรียนเปรมติณสูลานนท์ อบจ.ขอนแก่น', color: '#92C2C2', size: 'xs' },
            ],
          },
          body: {
            type: 'box',
            layout: 'vertical',
            spacing: 'md',
            contents: [
              {
                type: 'text',
                text:
                  payload.type === 'consent_request'
                    ? 'โรงเรียนขออนุญาตส่งข่าวความก้าวหน้าการเรียนผ่าน LINE ข่าวมีเฉพาะเรื่องการเรียน ไม่มีข้อมูลสุขภาพหรือครอบครัว'
                    : 'มีข้อความใหม่เกี่ยวกับความก้าวหน้าการเรียนของบุตรหลาน กรุณากดปุ่มด้านล่างเพื่อยืนยันตัวตนและเปิดอ่านอย่างปลอดภัย',
                wrap: true,
                size: 'sm',
                color: '#2B3E50',
              },
            ],
          },
          footer: {
            type: 'box',
            layout: 'vertical',
            contents: [
              {
                type: 'button',
                style: 'primary',
                color: '#4A7C82',
                action: {
                  type: 'uri',
                  label: 'เปิดอ่านในแอป (ปลอดภัย)',
                  uri: `${payload.liffUrl}?code=${encodeURIComponent(payload.studentCode)}`,
                },
              },
            ],
          },
        },
      },
    ],
  };
}

/**
 * LINE OA Webhook endpoint (verifies X-Line-Signature before handling events).
 */
export const lineWebhook = onRequest(
  { region: 'asia-southeast1', secrets: [LINE_CHANNEL_SECRET] },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).send('Method Not Allowed');
      return;
    }

    const signature = req.get('x-line-signature');
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    if (!verifyLineSignature(rawBody, signature, LINE_CHANNEL_SECRET.value())) {
      res.status(401).send('Invalid signature');
      return;
    }

    res.status(200).json({ ok: true });
  }
);

/**
 * Authenticated Callable Function to send privacy-safe LINE Push Notification to a bound parent.
 */
export const sendLineParentNotice = onCall(
  { region: 'asia-southeast1', secrets: [LINE_CHANNEL_ACCESS_TOKEN] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบก่อนส่งแจ้งเตือน');
    }
    const role = String(request.auth.token.role || '');
    if (!['sysadmin', 'admin', 'teacher', 'counselor', 'case_manager'].includes(role)) {
      throw new HttpsError('permission-denied', 'ไม่มีสิทธิ์ส่งข้อความแจ้งเตือนผู้ปกครอง');
    }

    const { studentCode, type } = request.data as {
      studentCode?: string;
      type?: LineNotifyPayload['type'];
    };

    if (!studentCode || !/^[A-Za-z0-9_-]{3,32}$/.test(studentCode)) {
      throw new HttpsError('invalid-argument', 'รหัสนักเรียนไม่ถูกต้อง');
    }
    const noticeType = type || 'plan_update';
    if (!ALLOWED_MESSAGE_TYPES.has(noticeType)) {
      throw new HttpsError('invalid-argument', 'ประเภทข้อความไม่ถูกต้อง');
    }

    const stuSnap = await admin.firestore().doc(`students/${studentCode}`).get();
    if (!stuSnap.exists) {
      throw new HttpsError('not-found', 'ไม่พบข้อมูลนักเรียน');
    }
    const stuData = stuSnap.data() || {};

    // Room / case-manager authorization check for non-admin staff
    if (role === 'teacher' || role === 'case_manager') {
      const tokenRooms = Array.isArray(request.auth.token.rooms) ? request.auth.token.rooms : [];
      const hasRoom = tokenRooms.includes(stuData.room) || request.auth.token.room === stuData.room;
      const isCaseMgr = stuData.assignedCaseManagerId === request.auth.uid;
      if (!hasRoom && !isCaseMgr) {
        throw new HttpsError('permission-denied', 'ไม่มีสิทธิ์ส่งข้อความสำหรับนักเรียนนอกห้องที่ปรึกษา');
      }
    }

    if (noticeType !== 'consent_request' && stuData.parentConsent !== true) {
      throw new HttpsError('failed-precondition', 'ผู้ปกครองยังไม่ได้ยินยอมรับข่าวสารตาม PDPA');
    }

    const lineBindSnap = await admin.firestore().doc(`students/${studentCode}/sensitive/lineBinding`).get();
    const boundLineUserId = String(lineBindSnap.data()?.parentLineUserId || '');
    if (!/^U[0-9a-f]{32}$/.test(boundLineUserId)) {
      throw new HttpsError('failed-precondition', 'ไม่พบบัญชี LINE ของผู้ปกครองที่ผูกไว้ในระบบ');
    }

    const liffId = process.env.LINE_LIFF_ID || '';
    if (!liffId) {
      throw new HttpsError('failed-precondition', 'ยังไม่ได้ตั้งค่า LINE_LIFF_ID บนเซิร์ฟเวอร์');
    }

    const body = buildPrivacySafeLineMessage({
      lineUserId: boundLineUserId,
      studentCode,
      type: noticeType,
      liffUrl: `${ALLOWED_LIFF_ORIGIN}/${liffId}`,
    });

    const resp = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${LINE_CHANNEL_ACCESS_TOKEN.value()}`,
      },
      body: JSON.stringify(body),
    });

    if (!resp.ok) {
      throw new HttpsError('internal', `LINE API returned status ${resp.status}`);
    }

    return { ok: true };
  }
);

/**
 * SysAdmin-only Callable Function to assign Firebase Auth Custom Claims (role, rooms[], studentCode).
 */
export const setUserRoleClaims = onCall({ region: 'asia-southeast1' }, async (request) => {
  if (!request.auth || request.auth.token.role !== 'sysadmin') {
    throw new HttpsError('permission-denied', 'เฉพาะ SysAdmin เท่านั้นที่กำหนดสิทธิ์ได้');
  }
  const { targetUid, role, rooms, studentCode } = request.data as {
    targetUid?: string;
    role?: string;
    rooms?: unknown;
    studentCode?: string;
  };
  if (typeof targetUid !== 'string' || targetUid.trim().length < 3 || targetUid.length > 128) {
    throw new HttpsError('invalid-argument', 'targetUid ไม่ถูกต้อง');
  }
  if (typeof role !== 'string' || !ALLOWED_CLAIM_ROLES.has(role)) {
    throw new HttpsError('invalid-argument', 'role ไม่ถูกต้อง');
  }
  if (studentCode !== undefined && studentCode !== null && !/^[A-Za-z0-9_-]{3,32}$/.test(String(studentCode))) {
    throw new HttpsError('invalid-argument', 'studentCode ไม่ถูกต้อง');
  }

  let validatedRooms: string[] = [];
  if (Array.isArray(rooms)) {
    if (rooms.length > 30 || !rooms.every((r) => typeof r === 'string' && r.length > 0 && r.length <= 20)) {
      throw new HttpsError('invalid-argument', 'รูปแบบรายการห้องเรียนไม่ถูกต้อง');
    }
    validatedRooms = rooms;
  }

  await admin.auth().setCustomUserClaims(targetUid.trim(), {
    role,
    rooms: validatedRooms,
    studentCode: studentCode ? String(studentCode) : null,
  });

  await admin.firestore().collection('auditLogs').add({
    uid: request.auth.uid,
    role: 'sysadmin',
    roleLabel: 'แอดมินระบบ',
    action: `กำหนดสิทธิ์ Custom Claims (${role}) ให้ UID ${targetUid.trim()}`,
    timestamp: new Date().toISOString(),
  });

  return { ok: true };
});

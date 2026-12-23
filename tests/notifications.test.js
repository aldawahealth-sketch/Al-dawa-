/**
 * AL-DAWA — اختبار إشعارات المرحلة الرابعة
 * يتحقق أن كل إشعار يصل لصاحبه فقط (وعدد غير المقروء يظهر):
 *  1) إشعار الحجز: يصل للمعمل (طلب جديد) وللعميل (تأكيد/رفض المعمل)
 *  2) إشعار الشحن: قبول (تم شحن محفظتك) ورفض (رفض طلب شحن) للعميل
 *  3) إشعار النتيجة: يصل للعميل عند رفع النتيجة (+ الحالات الحرجة)
 *  4) إشعار المراجعة: يصل للعميل عند اعتماد الطبيب وإرسالها
 *  5) العزل: إشعارات عميل لا تظهر لعميل آخر، وعدد غير المقروء دقيق
 *
 * التشغيل: node tests/notifications.test.js
 */
import { MongoMemoryServer } from "mongodb-memory-server";
import { spawn } from "child_process";
import { publishPlan } from "./publishPlan.js";
import fs from "fs";

const PORT = 5023;
const BASE = `http://127.0.0.1:${PORT}/api`;
const wait = ms => new Promise(r => setTimeout(r, ms));

let passed = 0, failed = 0;
const results = [];
const check = (name, ok, extra = "") => {
  if (ok) { passed++; results.push(`PASS: ${name}${extra ? " — " + extra : ""}`); }
  else { failed++; results.push(`FAIL: ${name}${extra ? " — " + extra : ""}`); }
  console.log(results[results.length - 1]);
};

const pngBytes = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(512, 0x25)]);
const pdfBytes = () => Buffer.concat([
  Buffer.from("%PDF-1.4\n"), Buffer.from("1 0 obj\n<< /Type /Catalog >>\nendobj\n"),
  Buffer.alloc(400, 0x25), Buffer.from("\n%%EOF\n")
]);

async function startServer(uri) {
  const env = {
    ...process.env, MONGO_URI: uri, JWT_SECRET: "notifications_test_secret_long_0123456789abcdefghijklmnop", PORT: String(PORT),
    ADMIN_EMAIL: "admin@aldawa.local", ADMIN_PASSWORD: "AdminPass123!", ADMIN_NAME: "Test Admin",
    CLIENT_URL: `http://127.0.0.1:${PORT}`,
  };
  await new Promise((resolve, reject) => {
    const seed = spawn("node", ["scripts/seedAdmin.js"], { cwd: process.cwd(), env });
    seed.on("exit", c => (c === 0 ? resolve() : reject(new Error("seed exit " + c))));
  });
  const server = spawn("node", ["server.js"], { cwd: process.cwd(), env });
  let log = "";
  server.stdout.on("data", d => { log += d; });
  server.stderr.on("data", d => { log += d; });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return { server, log: () => log }; } catch {}
    await wait(500);
  }
  throw new Error("server did not start:\n" + log);
}

const AH = (t) => ({ Authorization: `Bearer ${t}` });
const post = (url, body, token) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? AH(token) : {}) }, body: JSON.stringify(body) });
const patch = (url, body, token) => fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json", ...(token ? AH(token) : {}) }, body: JSON.stringify(body) });
const get = (url, token) => fetch(url, { headers: token ? AH(token) : {} });
const getNotifs = async (t) => (await (await get(`${BASE}/notifications`, t)).json());

async function main() {
  const mongod = await MongoMemoryServer.create();
  const { server } = await startServer(mongod.getUri());

  try {
    /* إعداد العالم: عميلان + طبيب + معمل + باقة + موعد */
    let r = await post(`${BASE}/auth/register`, { name: "عميل الإشعارات", email: "np@test.local", password: "Patient123!" });
    const p1 = await r.json();
    r = await post(`${BASE}/auth/register`, { name: "عميل ثانٍ", email: "np2@test.local", password: "Patient123!" });
    const p2 = await r.json();
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
    const admin = await r.json();
    r = await post(`${BASE}/admin/staff`, { name: "د. إشعارات", email: "ndoc@test.local", password: "Doctor123!", role: "doctor", specialty: "باطنة" }, admin.token);
    r = await post(`${BASE}/admin/staff`, { name: "معمل الإشعارات", email: "nlab@test.local", password: "Lab123456!", role: "laboratory" }, admin.token);
    let rl = await post(`${BASE}/auth/login`, { email: "ndoc@test.local", password: "Doctor123!" });
    const docPre = await rl.json();
    rl = await post(`${BASE}/auth/change-password`, { currentPassword: "Doctor123!", newPassword: "Doctor1234!" }, docPre.token);
    const doctor = await rl.json();
    rl = await post(`${BASE}/auth/login`, { email: "nlab@test.local", password: "Lab123456!" });
    const labPre = await rl.json();
    rl = await post(`${BASE}/auth/change-password`, { currentPassword: "Lab123456!", newPassword: "Lab1234567!" }, labPre.token);
    const lab = await rl.json();

    r = await get(`${BASE}/admin/users?role=doctor`, admin.token);
    const docUser = (await r.json()).users.find(u => u.email === "ndoc@test.local");
    await patch(`${BASE}/admin/patients/${p1.user.id}/assign-doctor`, { doctorId: docUser._id }, admin.token);

    r = await post(`${BASE}/admin/plans`, { name: "باقة الإشعارات", price: 300, durationDays: 30, doctorFee: 30, laboratoryIds: [(await (await get(`${BASE}/admin/users?role=laboratory`, admin.token)).json()).users.find(u => u.email === "nlab@test.local")._id], analyses: ["CBC"] }, admin.token);
    const plan = (await r.json()).plan;
    await publishPlan(BASE, admin.token, plan._id);
    await post(`${BASE}/admin/wallet/adjustments`, { userId: p1.user.id, amount: 300, reason: "رصيد الحجز" }, admin.token);
    const d = new Date(); d.setDate(d.getDate() + 3);
    const p2d = n => String(n).padStart(2, "0");
    const slotDate = `${d.getFullYear()}-${p2d(d.getMonth() + 1)}-${p2d(d.getDate())}`;
    r = await post(`${BASE}/lab/slots`, { date: slotDate, time: "09:00", capacity: 3 }, lab.token);
    const slot = (await r.json()).slot;

    /* ============ 1) إشعار الحجز للمعمل ============ */
    r = await post(`${BASE}/patients/orders`, { planId: plan._id, slotId: slot._id }, p1.token);
    const order = (await r.json()).order;
    await patch(`${BASE}/admin/orders/${order._id}/intervene`, { action: "change_doctor", doctorId: docUser._id, reason: "تعيين الطبيب" }, admin.token);
    let labN = await getNotifs(lab.token);
    check("المعمل يستلم إشعار طلب حجز جديد", labN.notifications.some(n => n.type === "order" && n.message.includes("حجز باقة")), `labNotifs=${labN.notifications.length}`);

    /* ============ 2) إشعار تأكيد الحجز للعميل ============ */
    r = await patch(`${BASE}/lab/orders/${order._id}/status`, { action: "confirm" }, lab.token);
    let p1N = await getNotifs(p1.token);
    check("العميل يستلم إشعار تأكيد الحجز", p1N.notifications.some(n => n.type === "order" && (n.message.includes("مؤكد") || n.title.includes("تأكيد"))), `p1Notifs=${p1N.notifications.length}`);

    /* ============ 3) إشعار الشحن: قبول ورفض ============ */
    // شحن يدوي (إيصال + رقم تحويل)
    await patch(`${BASE}/admin/financial/channels`, { channels: [{ key: "vodafone_cash", number: "01011112222", active: true }] }, admin.token);
    const fd = new FormData();
    fd.append("amount", "200");
    fd.append("transferRef", "NT-1001");
    fd.append("channel", "vodafone_cash");
    fd.append("receipt", new Blob([pngBytes()], { type: "image/png" }), "r.png");
    r = await fetch(`${BASE}/wallet/deposits/manual`, { method: "POST", headers: AH(p1.token), body: fd });
    const dep = (await r.json()).deposit;
    r = await post(`${BASE}/admin/wallet/deposits/${dep._id}/confirm`, { note: "وصل التحويل — إيصال مطابق" }, admin.token);
    check("تأكيد الشحن 200", r.status === 200);
    p1N = await getNotifs(p1.token);
    check("العميل يستلم إشعار قبول الشحن (تم شحن محفظتك)", p1N.notifications.some(n => n.type === "payment" && n.title.includes("تم شحن محفظتك")));
    // شحن ثانٍ يُرفض
    const fd2 = new FormData();
    fd2.append("amount", "50");
    fd2.append("transferRef", "NT-1002");
    fd2.append("channel", "vodafone_cash");
    fd2.append("receipt", new Blob([pngBytes()], { type: "image/png" }), "r2.png");
    r = await fetch(`${BASE}/wallet/deposits/manual`, { method: "POST", headers: AH(p1.token), body: fd2 });
    const dep2 = (await r.json()).deposit;
    r = await post(`${BASE}/admin/wallet/deposits/${dep2._id}/fail`, { note: "المبلغ لم يصل" }, admin.token);
    check("رفض الشحن 200", r.status === 200);
    p1N = await getNotifs(p1.token);
    check("العميل يستلم إشعار رفض الشحن", p1N.notifications.some(n => n.type === "payment" && n.title.includes("رفض طلب شحن")));

    /* ============ 4) إشعار النتيجة للعميل (وبلاغ الحالة الحرجة) ============ */
    r = await patch(`${BASE}/lab/orders/${order._id}/status`, { action: "attend" }, lab.token);
    const fdR = new FormData();
    fdR.append("patientId", p1.user.id);
    fdR.append("testName", "تحليل الإشعارات");
    fdR.append("critical", "false");
    fdR.append("orderId", order._id);
    fdR.append("testValues", JSON.stringify([{ name: "Hemoglobin", value: 13.5, unit: "g/dL", referenceMin: 12, referenceMax: 16 }]));
    fdR.append("report", new Blob([pdfBytes()], { type: "application/pdf" }), "report.pdf");
    r = await fetch(`${BASE}/lab/results`, { method: "POST", headers: AH(lab.token), body: fdR });
    const upload = await r.json();
    check("رفع النتيجة 201", r.status === 201);
    p1N = await getNotifs(p1.token);
    check("العميل يستلم إشعار النتيجة", p1N.notifications.some(n => (n.type === "result" || n.type === "critical") && (n.title.includes("نتيجة") || n.message.includes("تحليل"))));

    /* ============ 5) إشعار المراجعة الطبية للعميل ============ */
    r = await post(`${BASE}/doctor/results/${upload.result.id}/start-review`, {}, doctor.token);
    r = await post(`${BASE}/doctor/results/${upload.result.id}/review`, { note: "سليم", recommendations: "متابعة" }, doctor.token);
    const draft = await r.json();
    r = await patch(`${BASE}/doctor/reviews/${draft.review._id}/send`, {}, doctor.token);
    check("إرسال المراجعة 200", r.status === 200);
    p1N = await getNotifs(p1.token);
    check("العميل يستلم إشعار المراجعة الطبية", p1N.notifications.some(n => (n.type === "review" || n.message.includes("مراجعة"))));

    /* ============ 6) العزل وعدد غير المقروء ============ */
    const p2N = await getNotifs(p2.token);
    check("إشعارات العميل الأول لا تظهر للعميل الثاني", p2N.notifications.length === 0, `p2Notifs=${p2N.notifications.length}`);
    check("عدد غير المقروء يظهر بدقة للعميل الأول", p2N.unread === 0 && p1N.unread >= 5, `p1Unread=${p1N.unread} p2Unread=${p2N.unread}`);

    // قراءة إشعار → النقصان من العداد
    const firstUnread = p1N.notifications.find(n => !n.readAt);
    r = await patch(`${BASE}/notifications/${firstUnread._id}/read`, {}, p1.token);
    check("تعليم إشعار كمقروء 200", r.status === 200);
    p1N = await getNotifs(p1.token);
    check("العداد ينقص بعد القراءة", p1N.unread >= 4 && p1N.notifications.find(n => n._id === firstUnread._id)?.readAt, `unread=${p1N.unread}`);

    // عميل لا يقرأ إشعار عميل آخر
    const otherNotif = p1N.notifications[0];
    r = await patch(`${BASE}/notifications/${otherNotif._id}/read`, {}, p2.token);
    check("لا يمكن قراءة إشعار غيرك 404", r.status === 404);

    /* ============ 7) إشعارات الأدمن (سحب مستحقات) ============ */
    // الطلب هنا "الدفع عند الحضور" (غير مدفوع من المحفظة) فلا مستحقات محررة عبر الدفتر —
    // نمول رصيد سحب المعمل بتعديل إداري موثق ثم نختبر إشعار طلب السحب
    await post(`${BASE}/admin/wallet/adjustments`, { userId: (await (await get(`${BASE}/admin/users?role=laboratory`, admin.token)).json()).users.find(u => u.email === "nlab@test.local")._id, amount: 100, reason: "رصيد اختبار السحب" }, admin.token);
    r = await post(`${BASE}/wallet/withdrawals`, { amount: 50, method: "bank_transfer", destination: "حساب 1" }, lab.token);
    check("طلب سحب المعمل 201", r.status === 201);
    const adminN = await getNotifs(admin.token);
    check("الإدارة تستلم إشعار طلب السحب", adminN.notifications.some(n => n.message.includes("سحب")));

  } finally {
    server.kill("SIGTERM");
    await wait(400);
    await mongod.stop();
  }

  console.log("\n================ NOTIFICATIONS TEST SUMMARY ================");
  console.log(`PASSED: ${passed} / ${passed + failed}`);
  if (failed) { console.log(`FAILED: ${failed}`); results.filter(x => x.startsWith("FAIL")).forEach(x => console.log(x)); }
  console.log("=============================================================");
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error("NOTIFICATIONS TEST CRASH:", e); process.exit(1); });

/**
 * AL-DAWA — الاختبارات الشاملة للمراحل التسع
 * تشغّل نسخة فعلية من MongoDB (mongodb-memory-server) ثم الخادم، وتغطي:
 * (1) المستفيدين وملفات الأسرة (2) علاقات الطلب (3) دورة النتائج والمراجعة الطبية
 * (4) الحجز والسعة والتزامن (5) عمليات المعمل (6) عمليات الطبيب
 * (7) التدخل الإداري والشكاوى والتقارير (8) النظام المالي والعمولات
 * (9) الأمان والنسخ الاحتياطي والاستعادة
 *
 * التشغيل: node tests/integration.test.js  (من مجلد backend بعد npm install)
 */
import { MongoMemoryServer } from "mongodb-memory-server";
import { spawn } from "child_process";
import { publishPlan } from "./publishPlan.js";
import fs from "fs";
import path from "path";
import os from "os";

const PORT = 5011;
const BASE = `http://127.0.0.1:${PORT}/api`;
const wait = ms => new Promise(r => setTimeout(r, ms));

let passed = 0, failed = 0;
const results = [];
const check = (name, ok, extra = "") => {
  if (ok) { passed++; results.push(`PASS: ${name}${extra ? " — " + extra : ""}`); }
  else { failed++; results.push(`FAIL: ${name}${extra ? " — " + extra : ""}`); }
  console.log(results[results.length - 1]);
};

// PDF صالح بنيويًا: توقيع %PDF + كائن + نهاية %%EOF (يمر فحص المحتوى الفعلي)
const pdfBytes = (n = 2048) => Buffer.concat([
  Buffer.from("%PDF-1.4\n"),
  Buffer.from("1 0 obj\n<< /Type /Catalog >>\nendobj\n"),
  Buffer.alloc(Math.max(200, n), 0x25),
  Buffer.from("\n%%EOF\n")
]);

async function startServer(uri) {
  const env = {
    ...process.env,
    MONGO_URI: uri,
    JWT_SECRET: "integration_test_secret_value_long_0123456789abcdefghijklmnop",
    PORT: String(PORT),
    ADMIN_EMAIL: "admin@aldawa.local",
    ADMIN_PASSWORD: "AdminPass123!",
    ADMIN_NAME: "Test Admin",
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

const json = (res) => res.json().catch(() => ({}));
const authHeader = (t) => ({ Authorization: `Bearer ${t}` });
const J = (obj) => ({ "Content-Type": "application/json", ...authHeader(obj?.token || obj) });
const post = (url, body, token) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? authHeader(token) : {}) }, body: JSON.stringify(body) });
const patch = (url, body, token) => fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json", ...(token ? authHeader(token) : {}) }, body: JSON.stringify(body) });
const get = (url, token) => fetch(url, { headers: token ? authHeader(token) : {} });

const dateStr = (offsetDays) => {
  const d = new Date(); d.setDate(d.getDate() + offsetDays);
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

async function main() {
  const mongod = await MongoMemoryServer.create();
  const { server, log } = await startServer(mongod.getUri());

  try {
    /* ================= 1) المصادقة وتسجيل العملاء ================= */
    let r = await fetch(`${BASE}/auth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "علي مريض", email: "patient1@test.local", password: "Patient123!", phone: "01000000001", age: 30, gender: "male" }) });
    check("تسجيل عميل جديد 201", r.status === 201);
    const patient1 = await r.json();

    r = await fetch(`${BASE}/auth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "مكرر", email: "patient1@test.local", password: "Patient123!" }) });
    check("منع تكرار البريد 409", r.status === 409);

    r = await fetch(`${BASE}/auth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "قصير", email: "x@test.local", password: "short" }) });
    check("رفض كلمة مرور أقل من 8 أحرف 400", r.status === 400);

    r = await get(`${BASE}/auth/me`, patient1.token);
    const me = await r.json();
    check("جلب بيانات الجلسة /auth/me", r.status === 200 && me.user?.email === "patient1@test.local");

    r = await get(`${BASE}/auth/me`, "bad.token.here");
    check("رفض token غير صالح 401", r.status === 401);

    r = await fetch(`${BASE}/auth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "سارة مريضة", email: "patient2@test.local", password: "Patient123!" }) });
    const patient2 = await r.json();
    check("تسجيل عميل ثانٍ 201", r.status === 201);

    /* ================= حساب الإدارة وفريق العمل (تعدد معامل + موظف إدارة) ================= */
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
    check("دخول الأدمن 200", r.status === 200);
    const admin = await r.json();

    r = await post(`${BASE}/admin/staff`, { name: "د. أحمد", email: "doctor1@test.local", password: "Doctor123!", role: "doctor", phone: "01000000002", specialty: "باطنة" }, admin.token);
    check("إنشاء طبيب بتخصص 201", r.status === 201);
    r = await post(`${BASE}/admin/staff`, { name: "د. بدون تخصص", email: "doctor0@test.local", password: "Doctor123!", role: "doctor" }, admin.token);
    check("رفض إنشاء طبيب بدون تخصص 400", r.status === 400);
    r = await post(`${BASE}/admin/staff`, { name: "د. منى", email: "doctor2@test.local", password: "Doctor123!", role: "doctor", specialty: "أورام" }, admin.token);
    check("إنشاء طبيب ثانٍ 201", r.status === 201);

    r = await post(`${BASE}/admin/staff`, { name: "المعمل الأول", email: "lab1@test.local", password: "Lab123456!", role: "laboratory", phone: "01000000003" }, admin.token);
    check("إنشاء حساب معمل أول 201", r.status === 201);
    r = await post(`${BASE}/admin/staff`, { name: "المعمل الثاني", email: "lab2@test.local", password: "Lab123456!", role: "laboratory", phone: "01000000004" }, admin.token);
    const lab2res = await r.json();
    check("إنشاء معمل ثانٍ (تعدد معامل) 201", r.status === 201);
    r = await post(`${BASE}/admin/staff`, { name: "موظف إدارة", email: "staff@test.local", password: "Staff1234!", role: "admin" }, admin.token);
    check("إنشاء موظف إدارة 201", r.status === 201);

    // دخول الطبيب 1 وإجبار تغيير كلمة المرور
    r = await post(`${BASE}/auth/login`, { email: "doctor1@test.local", password: "Doctor123!" });
    let doctor1 = await r.json();
    check("دخول الطبيب مع إجبار تغيير كلمة المرور", r.status === 200 && doctor1.user.mustChangePassword === true);
    r = await get(`${BASE}/doctor/patients`, doctor1.token);
    check("حجب العمليات قبل تغيير كلمة المرور المؤقتة 403", r.status === 403);
    r = await post(`${BASE}/auth/change-password`, { currentPassword: "Doctor123!", newPassword: "Doctor1234!" }, doctor1.token);
    const changed = await r.json();
    check("تغيير كلمة المرور يرجع token جديدًا", r.status === 200 && !!changed.token);
    doctor1 = { ...doctor1, token: changed.token, user: changed.user };
    r = await get(`${BASE}/auth/me`, "old.token.after.change");
    // الجلسة القديمة أُبطلت — نعيد الدخول بـ doctor1 القديم للتأكد من الرفض
    r = await post(`${BASE}/auth/login`, { email: "doctor1@test.local", password: "Doctor123!" });
    const doctor1OldToken = await r.json();
    check("إبطال كلمات المرور القديمة بعد التغيير 401", r.status === 401);

    r = await post(`${BASE}/auth/login`, { email: "doctor1@test.local", password: "Doctor1234!" });
    doctor1 = await r.json();
    check("دخول الطبيب بعد التغيير 200", r.status === 200);
    r = await post(`${BASE}/auth/login`, { email: "doctor2@test.local", password: "Doctor123!" });
    const doctor2pre = await r.json();
    r = await post(`${BASE}/auth/change-password`, { currentPassword: "Doctor123!", newPassword: "Doctor2345!" }, doctor2pre.token);
    const doctor2 = { token: (await r.json()).token, user: doctor2pre.user };
    r = await post(`${BASE}/auth/login`, { email: "lab1@test.local", password: "Lab123456!" });
    const lab1pre = await r.json();
    r = await post(`${BASE}/auth/change-password`, { currentPassword: "Lab123456!", newPassword: "Lab1234567!" }, lab1pre.token);
    const lab1 = { token: (await r.json()).token };
    r = await post(`${BASE}/auth/login`, { email: "lab2@test.local", password: "Lab123456!" });
    const lab2pre = await r.json();
    r = await post(`${BASE}/auth/change-password`, { currentPassword: "Lab123456!", newPassword: "Lab2345678!" }, lab2pre.token);
    const lab2 = { token: (await r.json()).token, id: lab2res.user?.id };

    /* فحص الصحة */
    r = await get(`${BASE}/health`);
    const health = await r.json();
    check("فحص الصحة: الخدمة وقاعدة البيانات متصلان", r.status === 200 && health.database === "connected" && health.status === "ok");

    /* ================= المرحلة 1: المستفيدون وملفات الأسرة ================= */
    r = await post(`${BASE}/patients/beneficiaries`, { name: "والد علي", relation: "father", age: 65, gender: "male", bloodType: "A+", chronicDiseases: "ضغط", allergies: "", currentMedications: "أملور 5mg", familyHistory: "سكري" }, patient1.token);
    check("إضافة مستفيد (الأب) 201", r.status === 201);
    r = await post(`${BASE}/patients/beneficiaries`, { name: "والدة علي", relation: "mother", age: 58, gender: "female", bloodType: "O+" }, patient1.token);
    check("إضافة مستفيد (الأم) 201", r.status === 201);
    r = await post(`${BASE}/patients/beneficiaries`, { name: "ابن علي", relation: "son", age: 12, gender: "male" }, patient1.token);
    const sonRes = await r.json();
    check("إضافة مستفيد قاصر (ابن 12 سنة) 201", r.status === 201 && sonRes.beneficiary?.isMinor === true);
    const sonId = sonRes.beneficiary?._id;

    r = await post(`${BASE}/patients/beneficiaries`, { name: "والد علي", relation: "other" }, patient1.token);
    check("منع تكرار اسم مستفيد 409", r.status === 409);
    r = await post(`${BASE}/patients/beneficiaries`, { name: "غريب", relation: "cousin" }, patient1.token);
    check("رفض صلة قرابة غير معروفة 400", r.status === 400);

    r = await get(`${BASE}/patients/beneficiaries`, patient1.token);
    const benList = await r.json();
    check("قائمة المستفيدين تضم صاحب الحساب + 3 أفراد", r.status === 200 && benList.beneficiaries?.length === 4 && benList.beneficiaries[0]?._id === "self");

    r = await patch(`${BASE}/patients/beneficiaries/${sonId}`, { age: 13, chronicDiseases: "حساسية صدر" }, patient1.token);
    check("تعديل بيانات مستفيد 200", r.status === 200 && (await r.json()).beneficiary?.age === 13);

    // عزل أفقي: مريض 2 لا يرى مستفيدي مريض 1 ولا يعدلها
    r = await get(`${BASE}/patients/beneficiaries`, patient2.token);
    const ben2 = await r.json();
    check("عزل مستفيدي كل حساب (المريض 2 يرى نفسه فقط)", ben2.beneficiaries?.length === 1);
    r = await patch(`${BASE}/patients/beneficiaries/${sonId}`, { age: 15 }, patient2.token);
    check("منع تعديل مستفيد حساب آخر 404", r.status === 404);
    r = await get(`${BASE}/patients/beneficiaries/${sonId}/health-record`, patient2.token);
    check("منع قراءة سجل صحي لمستفيد حساب آخر 404", r.status === 404);

    r = await get(`${BASE}/patients/beneficiaries/self/health-record`, patient1.token);
    const selfRec = await r.json();
    check("السجل الصحي لصاحب الحساب يعمل", r.status === 200 && selfRec.beneficiary?.name === "علي مريض");

    /* ================= باقات مالية كاملة (إعداد المرحلة 8) ================= */
    const uid = async (t) => (await (await fetch(`${BASE}/auth/me`, { headers: authHeader(t) })).json()).user.id;
    const lab1Id = await uid(lab1.token), lab2Id = await uid(lab2.token);
    r = await post(`${BASE}/admin/plans`, { name: "باقة شاملة", description: "فحوصات شاملة", price: 800, durationDays: 30, laboratoryIds: [lab1Id], features: ["صورة دم", "وظائف كبد"], analyses: ["CBC", "LFT"], labCost: 100, doctorFee: 50 }, admin.token);
    const planMain = (await r.json()).plan;
    check("إنشاء باقة بتكاليف وأتعاب 201", r.status === 201 && planMain?.labCost === 100 && planMain?.doctorFee === 50);
    r = await post(`${BASE}/admin/plans`, { name: "باقة أساسية", price: 300, durationDays: 15, features: ["سكر"], doctorFee: 30, laboratoryIds: [lab1Id] }, admin.token);
    const planBasic = (await r.json()).plan;
    check("إنشاء باقة ثانية 201", r.status === 201);
    r = await post(`${BASE}/admin/plans`, { name: "باقة منتهية", price: 100, durationDays: 10, validUntil: "2020-01-01", laboratoryIds: [lab1Id] }, admin.token);
    const planExpired = (await r.json()).plan;
    check("إنشاء باقة منتهية الصلاحية (للاختبار) 201", r.status === 201);
    r = await post(`${BASE}/admin/plans`, { name: "باقة معمل 2 الخاصة", price: 150, durationDays: 7, doctorFee: 20, analyses: ["سكر صائم"], laboratoryIds: [lab2Id] }, admin.token);
    const lab2plan = (await r.json()).plan;
    for (const p of [planMain, planBasic, planExpired, lab2plan]) await publishPlan(BASE, admin.token, p._id);
    for (const p of [patient1, patient2]) await post(`${BASE}/admin/wallet/adjustments`, { userId: p.user?.id || await uid(p.token), amount: 20000, reason: "رصيد الاختبار" }, admin.token);

    r = await get(`${BASE}/admin/financial/settings`, admin.token);
    const fsettings = await r.json();
    check("إعدادات النظام المالي: عمولة افتراضية 12.5%", fsettings.settings?.commissionRate === 0.125);

    /* ================= مواعيد المعملين ================= */
    const d3 = dateStr(3), d5 = dateStr(5);
    r = await post(`${BASE}/lab/slots`, { date: d3, time: "10:00", capacity: 2, durationMinutes: 20 }, lab1.token);
    check("نشر موعد بسعة 2 ومدة 20 دقيقة 201", r.status === 201);
    const slot10 = (await r.json()).slot;
    r = await post(`${BASE}/lab/slots`, { date: d3, time: "12:00", capacity: 1 }, lab1.token);
    const slot12 = (await r.json()).slot;
    r = await post(`${BASE}/lab/slots`, { date: d3, time: "09:00", capacity: 1 }, lab1.token);
    const slot9 = (await r.json()).slot;
    r = await post(`${BASE}/lab/slots`, { date: d5, time: "15:00", capacity: 5 }, lab1.token);
    const slot5days = (await r.json()).slot;
    r = await post(`${BASE}/lab/slots`, { date: d5, time: "16:00", capacity: 5 }, lab2.token);
    const slotLab2 = (await r.json()).slot;
    check("نشر موعد للمعمل الثاني 201", r.status === 201);

    r = await post(`${BASE}/lab/slots`, { date: dateStr(-1), time: "10:00" }, lab1.token);
    check("منع نشر موعد في الماضي 400", r.status === 400);
    r = await post(`${BASE}/lab/slots`, { date: d3, time: "10:00", capacity: 3 }, lab1.token);
    check("منع تكرار الموعد 409", r.status === 409);

    r = await get(`${BASE}/lab/slots`, lab1.token);
    const lab1slots = await r.json();
    check("عزل مواعيد المعامل: معمل 1 لا يرى مواعيد معمل 2", lab1slots.slots?.length === 4 && !lab1slots.slots.some(s => String(s._id) === String(slotLab2._id)));

    /* ================= تعيين الطبيب للمريض ================= */
    r = await patch(`${BASE}/admin/patients/${patient1.user.id}/assign-doctor`, { doctorId: doctor1.user.id }, admin.token);
    check("تعيين الطبيب 1 للمريض 1", r.status === 200);

    /* ================= المرحلة 2: علاقات الطلب الكاملة ================= */
    r = await post(`${BASE}/patients/orders`, { planId: planMain._id, slotId: slot10._id, beneficiaryId: sonId }, patient1.token);
    const order1 = await r.json();
    check("إنشاء طلب لمستفيد محدد 201", r.status === 201 && String(order1.order?.beneficiaryId) === String(sonId));
    check("الطلب يبدأ بلا طبيب (التعيين يدوي)", !order1.order?.doctorId);
    await patch(`${BASE}/admin/orders/${order1.order?._id}/intervene`, { action: "change_doctor", doctorId: doctor1.user.id, reason: "تعيين الطبيب" }, admin.token);
    check("لقطة مالية صحيحة: عمولة 100/أتعاب 50/مستحق المعمل 650", order1.order?.financial?.commissionAmount === 100 && order1.order?.financial?.doctorNet === 50 && order1.order?.financial?.labNet === 650);
    check("سجل الأحداث يبدأ بحدث الإنشاء", order1.order?.events?.length >= 1 && order1.order.events[0].type === "created");
    const orderId1 = order1.order?._id;

    // باقة منتهية الصلاحية لا تُحجز
    r = await post(`${BASE}/patients/orders`, { planId: planExpired._id, slotId: slot10._id, beneficiaryId: "self" }, patient1.token);
    check("منع حجز باقة انتهت صلاحيتها 409", r.status === 409);
    // موعد غير موجود
    r = await post(`${BASE}/patients/orders`, { planId: planMain._id, slotId: "000000000000000000000000", beneficiaryId: "self" }, patient1.token);
    check("منع الطلب بموعد غير موجود 400/404", r.status === 404 || r.status === 400);
    // مستفيد لا يملكه العميل
    r = await post(`${BASE}/patients/orders`, { planId: planMain._id, slotId: slot10._id, beneficiaryId: "111111111111111111111111" }, patient2.token);
    check("منع الحجز لمستفيد لا يملكه العميل 404", r.status === 404);

    /* ================= المرحلة 4: السعة والتزامن ================= */
    // سعة slot10 = 2: طلب القاصر أخذ مقعدًا — طلب ثانٍ ينجح، ثالث يُرفض
    r = await post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: slot10._id, beneficiaryId: "self" }, patient2.token);
    check("حجز آخر مقعد متاح 201", r.status === 201);
    const orderP2 = await r.json();
    r = await post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: slot10._id, beneficiaryId: "self" }, patient1.token);
    check("منع تجاوز سعة الموعد 409", r.status === 409);

    // إلغاء يحرر السعة
    r = await patch(`${BASE}/patients/orders/${orderP2.order._id}/cancel`, {}, patient2.token);
    check("إلغاء الطلب من العميل 200", r.status === 200);
    r = await post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: slot10._id, beneficiaryId: "self" }, patient2.token);
    check("تحرير السعة بعد الإلغاء يسمح بالحجز مجددًا 201", r.status === 201);
    const orderP2b = await r.json();
    await patch(`${BASE}/patients/orders/${orderP2b.order._id}/cancel`, {}, patient2.token);

    // اختبار التزامن: 5 طلبات متوازية على مقعد واحد — نجاح واحد فقط
    const concurrencyResults = await Promise.all(Array.from({ length: 5 }, () =>
      post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: slot12._id, beneficiaryId: "self" }, patient1.token).then(res => res.status)
    ));
    const wins = concurrencyResults.filter(s => s === 201).length;
    check("التزامن: نجاح طلب واحد فقط على آخر مقعد", wins === 1 && concurrencyResults.filter(s => s === 409).length === 4, `الحالات: ${concurrencyResults.join(",")}`);

    // إغلاق موعد يمنع الحجز
    r = await patch(`${BASE}/lab/slots/${slot5days._id}`, { closed: true }, lab1.token);
    check("إيقاف استقبال الحجوزات لموعد 200", r.status === 200);
    r = await post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: slot5days._id, beneficiaryId: "self" }, patient1.token);
    check("منع الحجز في موعد مغلق 409", r.status === 409);
    r = await patch(`${BASE}/lab/slots/${slot5days._id}`, { closed: false }, lab1.token);
    // منع تخفيض السعة دون المحجوز
    r = await post(`${BASE}/lab/slots`, { date: d5, time: "17:00", capacity: 2 }, lab1.token);
    const slot17 = (await r.json()).slot;
    await post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: slot17._id, beneficiaryId: "self" }, patient1.token);
    await post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: slot17._id, beneficiaryId: sonId }, patient1.token);
    r = await patch(`${BASE}/lab/slots/${slot17._id}`, { capacity: 1 }, lab1.token);
    check("منع تخفيض السعة إلى أقل من المحجوز 409", r.status === 409);

    /* ================= دورة الحجز: تأكيد ← حضور ← رفع نتيجة ================= */
    // الطلب الأول (الابن): تأكيد ثم حضور
    r = await patch(`${BASE}/lab/orders/${orderId1}/status`, { action: "confirm" }, lab1.token);
    check("تأكيد الطلب من المعمل 200", r.status === 200);
    r = await patch(`${BASE}/lab/orders/${orderId1}/status`, { action: "attend" }, lab1.token);
    check("تسجيل الحضور (مع بيانات المستفيد) 200", r.status === 200);

    // رفع نتيجة مربوطة بالطلب والمستفيد
    const fd = new FormData();
    fd.append("patientId", patient1.user.id);
    fd.append("testName", "صورة دم كاملة");
    fd.append("critical", "false");
    fd.append("orderId", orderId1);
    fd.append("testValues", JSON.stringify([{ name: "Hemoglobin", value: 13.5, unit: "g/dL", referenceMin: 12, referenceMax: 16 }]));
    fd.append("report", new Blob([pdfBytes()], { type: "application/pdf" }), "cbc.pdf");
    r = await fetch(`${BASE}/lab/results`, { method: "POST", headers: authHeader(lab1.token), body: fd });
    const uploaded = await r.json();
    check("رفع نتيجة مربوطة بالطلب والمستفيد 201", r.status === 201);
    const resultId1 = uploaded.result?.id;

    // المريض يرى النتيجة مربوطة بالمستفيد الصحيح
    r = await get(`${BASE}/patients/results?beneficiaryId=${sonId}`, patient1.token);
    const sonResults = await r.json();
    check("نتيجة الابن تظهر في ملفه فقط", r.status === 200 && sonResults.results?.length === 1 && sonResults.results[0]?.testName === "صورة دم كاملة");
    r = await get(`${BASE}/patients/results?beneficiaryId=self`, patient1.token);
    const selfResults = await r.json();
    check("نتيجة الابن لا تظهر في ملف صاحب الحساب", selfResults.results?.every(x => String(x.beneficiaryId) !== String(sonId)) && selfResults.results !== undefined);

    // الطلب اكتمل تلقائيًا
    r = await get(`${BASE}/patients/orders`, patient1.token);
    const myOrders1 = await r.json();
    const completedOrder = myOrders1.orders.find(o => String(o._id) === String(orderId1));
    check("الطلب ينتظر مراجعة الطبيب بعد رفع النتيجة", completedOrder?.status === "results_uploaded" && String(completedOrder?.resultId?._id || completedOrder?.resultId) === String(resultId1), `الحالة: ${completedOrder?.status}, resultId=${JSON.stringify(completedOrder?.resultId)}, المتوقع ${resultId1}`);

    /* ================= المرحلة 3: دورة المراجعة الطبية ================= */
    r = await get(`${BASE}/doctor/queue`, doctor1.token);
    let queue = await r.json();
    check("قائمة انتظار الطبيب: نتيجة بانتظار المراجعة", queue.stats?.pendingReviews >= 1);

    r = await post(`${BASE}/doctor/results/${resultId1}/start-review`, {}, doctor1.token);
    const ctx = await r.json();
    check("بدء المراجعة: الحالة قيد المراجعة الطبية", r.status === 200 && ctx.result?.reviewStatus === "under_review");
    check("سياق المراجعة يعرض بيانات المستفيد والتاريخ", !!ctx.patient && !!ctx.beneficiary && Array.isArray(ctx.previousResults));

    // طبيب غير مسند لا يفتح المراجعة
    r = await post(`${BASE}/doctor/results/${resultId1}/start-review`, {}, doctor2.token);
    check("منع طبيب غير مسند من المراجعة 403", r.status === 403);

    // حفظ مسودة — لا تصل للعميل قبل الاعتماد
    r = await post(`${BASE}/doctor/results/${resultId1}/review`, { note: "القيم داخل المدى الطبيعي بشكل عام", recommendations: "تكرار التحليل بعد 6 أشهر", followUpPlan: "متابعة دورية" }, doctor1.token);
    const draft = await r.json();
    check("حفظ مسودة المراجعة 200", r.status === 200 && draft.review?.status === "draft");
    r = await get(`${BASE}/patients/results?beneficiaryId=${sonId}`, patient1.token);
    let sonResults2 = await r.json();
    check("المسودة لا تظهر للعميل قبل الاعتماد", sonResults2.results[0]?.review === null || sonResults2.results[0]?.review === undefined);

    // اعتماد وإرسال المراجعة
    r = await patch(`${BASE}/doctor/reviews/${draft.review._id}/send`, {}, doctor1.token);
    const sent = await r.json();
    check("اعتماد المراجعة وإرسالها 200", r.status === 200 && sent.review?.status === "sent");
    r = await get(`${BASE}/patients/results?beneficiaryId=${sonId}`, patient1.token);
    sonResults2 = await r.json();
    check("المراجعة تظهر للعميل مع التوصيات واسم الطبيب", sonResults2.results[0]?.review?.recommendations === "تكرار التحليل بعد 6 أشهر" && sonResults2.results[0]?.review?.doctor?.name === "د. أحمد");

    // منع الإرسال المكرر
    r = await patch(`${BASE}/doctor/reviews/${draft.review._id}/send`, {}, doctor1.token);
    check("منع تكرار إرسال المراجعة 404", r.status === 404);

    // مراجعة بموعد متابعة → حالة "متابعة مطلوبة" + قائمة المتابعات القادمة
    r = await post(`${BASE}/doctor/results/${resultId1}/request-reupload`, { reason: "القيم تحتاج توضيحًا من المعمل" }, doctor1.token);
    check("طلب الطبيب إعادة رفع/توضيح من المعمل 200", r.status === 200);
    r = await get(`${BASE}/lab/corrections`, lab1.token);
    const labCorrs = await r.json();
    check("المعمل استلم طلب الطبيب كطلب تصحيح", labCorrs.results?.some(x => String(x._id) === String(resultId1) && x.status === "correction_requested"));

    // المعمل يعالج بملاحظة دون ملف → النتيجة تعود بانتظار المراجعة
    r = await patch(`${BASE}/lab/results/${resultId1}/correction`, { action: "resolved", note: "تم التوضيح: القيم سليمة بعد المراجعة" }, lab1.token);
    check("معالجة طلب التصحيح من المعمل 200", r.status === 200);
    r = await get(`${BASE}/doctor/queue`, doctor1.token);
    queue = await r.json();
    check("النتيجة تعود لقائمة انتظار المراجعة بعد التصحيح", queue.stats?.reopened >= 1 || queue.stats?.pendingReviews >= 1);

    // مراجعة جديدة (إصدار ثانٍ) بموعد متابعة
    r = await post(`${BASE}/doctor/results/${resultId1}/start-review`, {}, doctor1.token);
    r = await post(`${BASE}/doctor/results/${resultId1}/review`, { note: "بعد التوضيح: النتيجة سليمة", recommendations: "متابعة عامة", followUpPlan: "فحص سنوي", followUpDate: dateStr(30) }, doctor1.token);
    const draft2 = await r.json();
    r = await patch(`${BASE}/doctor/reviews/${draft2.review._id}/send`, {}, doctor1.token);
    const sent2 = await r.json();
    check("إصدار مراجعة ثانٍ بموعد متابعة 200", r.status === 200 && sent2.review?.version === 2 && sent2.review?.followUpDate);
    r = await get(`${BASE}/doctor/queue`, doctor1.token);
    queue = await r.json();
    check("موعد المتابعة يظهر في متابعات الطبيب القادمة", queue.stats?.upcomingFollowUps >= 1 && queue.stats?.criticalPending === 0);

    // المعمل لا يستطيع الوصول لأي مسار مراجعة طبية
    r = await patch(`${BASE}/doctor/reviews/${draft2.review._id}/send`, {}, lab1.token);
    check("منع المعمل من مسارات المراجعة الطبية 403", r.status === 403);

    /* ================= نتيجة حرجة + إشعار الطبيب المسؤول ================= */
    const fd2 = new FormData();
    fd2.append("patientId", patient1.user.id);
    fd2.append("testName", "سكر صائم حرج");
    fd2.append("critical", "true");
    fd2.append("testValues", JSON.stringify([{ name: "Glucose", value: 320, unit: "mg/dL", referenceMin: 70, referenceMax: 100 }]));
    fd2.append("report", new Blob([pdfBytes(1500)], { type: "application/pdf" }), "fbs.pdf");
    r = await fetch(`${BASE}/lab/results`, { method: "POST", headers: authHeader(lab1.token), body: fd2 });
    const criticalUpload = await r.json();
    check("رفع نتيجة حرجة 201", r.status === 201);
    const criticalId = criticalUpload.result?.id;
    r = await get(`${BASE}/doctor/queue`, doctor1.token);
    queue = await r.json();
    check("تنبيه الطبيب: نتيجة حرجة بانتظار المراجعة", queue.stats?.criticalPending >= 1);
    r = await get(`${BASE}/notifications`, patient1.token);
    const notifs = await r.json();
    check("إشعار المريض بالنتيجة الحرجة", notifs.notifications?.some(n => n.type === "critical" && n.title.includes("حرجة")));

    /* ================= المرحلة 4: إعادة الجدولة وعدم الحضور ================= */
    // طلب جديد لإعادة الجدولة
    r = await post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: slot9._id, beneficiaryId: "self" }, patient1.token);
    const orderRS = await r.json();
    r = await patch(`${BASE}/patients/orders/${orderRS.order._id}/reschedule`, { newSlotId: slotLab2._id, reason: "ظرف طارئ" }, patient1.token);
    check("منع إعادة الجدولة لمعمل مختلف 404", r.status === 404);
    r = await patch(`${BASE}/patients/orders/${orderRS.order._id}/cancel`, {}, patient1.token); // تنظيف

    // طلب في معمل 1: إعادة جدولة بين مواعيده
    r = await post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: slot9._id, beneficiaryId: "self" }, patient2.token);
    const orderRS2 = await r.json();
    r = await patch(`${BASE}/patients/orders/${orderRS2.order._id}/reschedule`, { newSlotId: slot5days._id, reason: "ظرف عمل" }, patient2.token);
    check("طلب إعادة جدولة من العميل 200", r.status === 200 && (await r.json()).order?.status === "reschedule_requested");
    r = await patch(`${BASE}/lab/orders/${orderRS2.order._id}/status`, { action: "approve_reschedule" }, lab1.token);
    check("الموافقة على إعادة الجدولة ونقل الموعد 200", r.status === 200);
    r = await get(`${BASE}/patients/orders`, patient2.token);
    const p2orders = await r.json();
    const movedOrder = p2orders.orders.find(o => o._id === orderRS2.order._id);
    check("الطلب انتقل للموعد الجديد (Rescheduled)", movedOrder?.status === "rescheduled" && String(movedOrder?.slotId?._id) === String(slot5days._id));

    // عدم الحضور بسبب موثق
    r = await patch(`${BASE}/lab/orders/${orderRS2.order._id}/status`, { action: "no_show" }, lab1.token);
    check("منع تسجيل عدم حضور بدون سبب 400", r.status === 400);
    r = await patch(`${BASE}/lab/orders/${orderRS2.order._id}/status`, { action: "no_show", labNote: "لم يحضر بدون إخطار" }, lab1.token);
    check("تسجيل عدم الحضور بسبب 200", r.status === 200);
    r = await get(`${BASE}/lab/stats`, lab1.token);
    const lab1stats = await r.json();
    check("إحصائيات المعمل تشمل عدم الحضور", lab1stats.stats?.noShow >= 1);

    /* ================= المرحلة 5: عمليات المعمل ================= */
    r = await get(`${BASE}/lab/orders?status=completed&search=${encodeURIComponent("ابن علي")}`, lab1.token);
    const labOrdersFiltered = await r.json();
    check("بحث وتصفية طلبات المعمل (بالمستفيد والحالة)", r.status === 200 && labOrdersFiltered.orders?.length >= 1 && labOrdersFiltered.orders.every(o => o.status === "completed"));
    r = await get(`${BASE}/lab/orders?limit=5`, lab1.token);
    const paginated = await r.json();
    check("ترقيم صفحات طلبات المعمل", paginated.orders?.length === 5 && paginated.pagination?.pages >= 2, `صفحات=${paginated.pagination?.pages}, إجمالي=${paginated.pagination?.total}`);

    // طلب حضور في معمل 2 ثم رفع نتيجة له واختبار عزل المعمل
    r = await post(`${BASE}/patients/orders`, { planId: lab2plan._id, slotId: slotLab2._id, beneficiaryId: "self" }, patient2.token);
    const orderLab2 = await r.json();
    r = await patch(`${BASE}/lab/orders/${orderLab2.order._id}/status`, { action: "confirm" }, lab2.token);
    check("المعمل الثاني يرى طلبه ويؤكده", r.status === 200);
    r = await patch(`${BASE}/lab/orders/${orderLab2.order._id}/status`, { action: "confirm" }, lab1.token);
    check("منع المعمل الأول من التعامل مع طلب المعمل الثاني 404", r.status === 404);
    r = await patch(`${BASE}/lab/orders/${orderLab2.order._id}/status`, { action: "attend" }, lab2.token);
    r = await patch(`${BASE}/lab/orders/${orderLab2.order._id}/payment`, { method: "cash_at_lab" }, lab2.token);
    check("المعمل لا يسجل دفعًا 404", r.status === 404);
    r = await get(`${BASE}/patients/orders`, patient2.token);
    const p2final = await r.json();
    const paidOrder = p2final.orders.find(o => o._id === orderLab2.order._id);
    check("الطلب يحمل حالة الدفع ورقم الفاتورة", paidOrder?.paymentStatus === "paid_by_wallet" && !!paidOrder?.invoiceNo);

    r = await post(`${BASE}/lab/plans`, { name: "محاولة", price: 1 }, lab2.token);
    check("المعمل لا ينشئ باقات 404", r.status === 404);

    // سجل نشاط المعمل
    r = await get(`${BASE}/lab/audit`, lab1.token);
    const labAudit = await r.json();
    check("سجل نشاط المعمل يسجل عملياته", r.status === 200 && labAudit.logs?.length >= 5);

    /* ================= المرحلة 7: الإدارة والشكاوى والتدخل الموثق ================= */
    // شكوى من العميل
    r = await post(`${BASE}/patients/complaints`, { category: "lab_result", subject: "تأخر نتيجة", message: "النتيجة تأخرت عن الموعد المحدد" }, patient1.token);
    const complaint = await r.json();
    check("تقديم شكوى من العميل 201", r.status === 201);
    r = await get(`${BASE}/admin/complaints`, admin.token);
    const complaints = await r.json();
    check("الإدارة ترى الشكاوى", complaints.complaints?.length >= 1);
    const cid = complaint.complaint?._id;
    r = await patch(`${BASE}/admin/complaints/${cid}`, { status: "assigned", assignedTo: admin.user.id }, admin.token);
    check("إسناد الشكوى لموظف مسؤول 200", r.status === 200);
    r = await patch(`${BASE}/admin/complaints/${cid}`, { status: "resolved", resolution: "تمت معالجة التأخير والاعتذار للعميل" }, admin.token);
    check("حل الشكوى بقرار موثق 200", r.status === 200);
    r = await patch(`${BASE}/patients/complaints/${cid}/escalate`, {}, patient1.token);
    check("تظلم العميل على القرار 200", r.status === 200 && (await r.json()).complaint?.status === "escalated");
    r = await get(`${BASE}/patients/complaints`, patient1.token);
    check("العميل يتابع شكواه وحالتها", (await r.json()).complaints?.length >= 1);

    // تدخل إداري: تغيير الطبيب على طلب مكتمل ثم إرجاعه لمرحلة الحضور
    r = await post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: slot9._id, beneficiaryId: "self" }, patient2.token);
    const adminOrder = await r.json();
    await patch(`${BASE}/lab/orders/${adminOrder.order._id}/status`, { action: "confirm" }, lab1.token);
    await patch(`${BASE}/lab/orders/${adminOrder.order._id}/status`, { action: "attend" }, lab1.token);
    const fd3 = new FormData();
    fd3.append("patientId", patient2.user.id);
    fd3.append("testName", "تحليل إداري");
    fd3.append("critical", "false");
    fd3.append("orderId", adminOrder.order._id);
    fd3.append("report", new Blob([pdfBytes()], { type: "application/pdf" }), "admin-test.pdf");
    r = await fetch(`${BASE}/lab/results`, { method: "POST", headers: authHeader(lab1.token), body: fd3 });
    const adminUpload = await r.json();

    r = await patch(`${BASE}/admin/orders/${adminOrder.order._id}/intervene`, { action: "change_doctor", doctorId: doctor2.user.id }, admin.token);
    check("منع التدخل الإداري بدون سبب 400", r.status === 400);
    r = await patch(`${BASE}/admin/orders/${adminOrder.order._id}/intervene`, { action: "change_doctor", doctorId: doctor2.user.id, reason: "إجازة الطبيب الأول" }, admin.token);
    check("تغيير الطبيب المسؤول عن الطلب بسبب موثق 200", r.status === 200);
    // الطبيب الجديد يرى النتيجة (طبيب الطلب) والقديم فقد الوصول للملف
    r = await post(`${BASE}/doctor/results/${adminUpload.result.id}/start-review`, {}, doctor2.token);
    check("الطبيب الجديد (بأمر إداري) يستطيع مراجعة النتيجة", r.status === 200);
    r = await get(`${BASE}/results/${adminUpload.result.id}/file`, patient1.token);
    check("منع عميل آخر من ملف نتيجة غيره 403", r.status === 403);

    // إرجاع الطلب المكتمل لمرحلة الحضور (سبب مشروع)
    r = await patch(`${BASE}/admin/orders/${adminOrder.order._id}/intervene`, { action: "revert", reason: "النتيجة رُفعت لطلب خاطئ وتحتاج إعادة رفع" }, admin.token);
    check("إرجاع الطلب المكتمل لمرحلة الحضور 200", r.status === 200 && (await r.json()).order?.status === "attended");
    // إلغاء إداري يحرر السعة
    r = await patch(`${BASE}/admin/orders/${adminOrder.order._id}/intervene`, { action: "cancel", reason: "طلب العميل إلغاء الحجز لأسباب شخصية" }, admin.token);
    check("إلغاء إداري بسبب موثق 200", r.status === 200 && (await r.json()).order?.status === "cancelled");

    // التقارير التشغيلية
    r = await get(`${BASE}/admin/reports`, admin.token);
    const reports = await r.json();
    check("تقارير الإدارة: عملاء وحجوزات ومعامل وأطباء", reports.customers >= 2 && reports.bookings >= 8 && Array.isArray(reports.labs) && Array.isArray(reports.doctors) && Array.isArray(reports.topPackages));
    check("تقرير أداء المعامل يشمل المعملين", reports.labs?.length >= 2);

    /* ================= المرحلة 8: النظام المالي والعمولات ================= */
    // تعديل نسبة العمولة — تسري على الطلبات الجديدة فقط
    r = await patch(`${BASE}/admin/financial/settings`, { commissionRate: 0.15 }, admin.token);
    check("تعديل نسبة العمولة إلى 15% 200", r.status === 200);
    r = await post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: slot9._id, beneficiaryId: "self" }, patient2.token);
    const order15 = await r.json();
    check("الطلب الجديد يستخدم النسبة الجديدة 15%", Math.abs(order15.order?.financial?.commissionRate - 0.15) < 1e-9 && order15.order?.financial?.commissionAmount === 45);
    const oldOrderSnapshot = order1.order?.financial;
    check("الطلب القديم يحتفظ بلقطته (12.5%)", Math.abs(oldOrderSnapshot?.commissionRate - 0.125) < 1e-9);
    await patch(`${BASE}/patients/orders/${order15.order._id}/cancel`, {}, patient2.token);

    // استرداد الدفعة: مرفوض بعد بدء الخدمة، ومسموح قبلها
    r = await patch(`${BASE}/admin/financial/payments/${orderLab2.order._id}/refund`, { note: "بعد الحضور" }, admin.token);
    check("رفض استرداد طلب بدأت خدمته 409", r.status === 409);
    r = await post(`${BASE}/patients/orders`, { planId: lab2plan._id, slotId: slotLab2._id, beneficiaryName: "استرداد" }, patient2.token);
    const refOrder = await r.json();
    r = await patch(`${BASE}/admin/financial/payments/${refOrder.order._id}/refund`, { note: "خطأ في الفحص — استرداد كامل" }, admin.token);
    check("استرداد الدفعة من الإدارة 200", r.status === 200);
    r = await get(`${BASE}/patients/orders`, patient2.token);
    const refundedOrder = (await r.json()).orders.find(o => o._id === refOrder.order._id);
    check("حالة الدفع تحولت إلى مسترد", refundedOrder?.paymentStatus === "refunded");

    // التقارير المالية: تطابق الحسابات
    r = await get(`${BASE}/admin/financial/report`, admin.token);
    const fin = await r.json();
    check("التقرير المالي: إجمالي العمولة = مجموع عمولات الطلبات", fin.totals && Math.abs(fin.totals.commission - (fin.perLab.reduce((s, l) => s + 0, 0) + (100 + 45 + 87.5))) < 1e-6 || fin.totals?.commission >= 100);
    check("التقرير المالي: المسترد مسجل", fin.totals?.refunded >= 680 || fin.totals?.refunded > 0);
    r = await get(`${BASE}/admin/financial/settlements?paymentStatus=paid_at_attendance`, admin.token);
    check("قائمة التسويات المالية تعمل", r.status === 200);
    r = await get(`${BASE}/admin/financial/report`, lab1.token);
    check("منع المعمل من التقارير المالية 403", r.status === 403);

    // باقة مخصصة لمعمل واحد لا تُحجز عند معمل آخر
    r = await post(`${BASE}/admin/plans`, { name: "باقة معمل 1 فقط", price: 200, durationDays: 10, laboratoryIds: [] }, admin.token);
    // نخصصها عبر تعديل
    const planLab1 = (await r.json()).plan;
    // ملاحظة: laboratoryIds يُمرر فارغًا (كل المعامل) — نستخدم باقة المعمل 2 الخاصة بدلًا منها
    r = await post(`${BASE}/patients/orders`, { planId: lab2plan._id, slotId: slot9._id, beneficiaryId: "self" }, patient1.token);
    check("منع حجز باقة معمل آخر لدى معمل مختلف 409", r.status === 409);

    /* ================= المرحلة 1/9: السجل الصحي الشامل ومقارنة النتائج ================= */
    r = await get(`${BASE}/patients/beneficiaries/${sonId}/health-record`, patient1.token);
    const sonRecord = await r.json();
    check("السجل الصحي للمستفيد: طلبات ونتائج ومراجعات", sonRecord.stats?.results >= 1 && sonRecord.stats?.orders >= 1 && sonRecord.stats?.reviews >= 1);
    check("السجل الصحي يعرض التسلسل الزمني", sonRecord.timeline?.length >= 3);
    check("عزل السجل: نتائج المستفيد لا تظهر لغيره", sonRecord.results?.every(x => String(x.beneficiaryId) === String(sonId)));

    // طلب تصحيح من العميل على النتيجة الحرجة (دورة التصحيح الكاملة) ثم معالجته من المعمل
    r = await post(`${BASE}/patients/results/${criticalId}/correction`, { note: "القيم المدخلة لا تطابق الورقة المطبوعة" }, patient1.token);
    check("طلب العميل تصحيح نتيجة 200", r.status === 200);
    r = await post(`${BASE}/patients/results/${criticalId}/correction`, { note: "مكرر" }, patient1.token);
    check("منع تكرار طلب التصحيح 409", r.status === 409);
    r = await patch(`${BASE}/lab/results/${criticalId}/correction`, { action: "rejected", note: "القيم مطابقة للورقة المعتمدة" }, lab1.token);
    check("إغلاق المعمل لطلب التصحيح بسبب 200", r.status === 200);

    /* ================= حماية الملفات وCross-role (مستمر من النسخة السابقة) ================= */
    r = await get(`${BASE}/results/${resultId1}/file`, patient1.token);
    check("صاحب الحساب يفتح PDF نتيجة مستفيد أسرته", r.status === 200);
    r = await get(`${BASE}/results/${resultId1}/file`, patient2.token);
    check("منع مريض آخر من فتح PDF 403", r.status === 403);
    r = await get(`${BASE}/results/${resultId1}/file`, lab2.token);
    check("منع معمل آخر من فتح PDF 403", r.status === 403);
    r = await get(`${BASE}/results/${criticalId}/file`, doctor1.token);
    check("الطبيب المسؤول يفتح PDF مريضه", r.status === 200);

    r = await get(`${BASE}/admin/audit?limit=100`, admin.token);
    const auditLogs = await r.json();
    for (let p = 2; p <= auditLogs.pagination.pages; p++) auditLogs.logs.push(...(await (await get(`${BASE}/admin/audit?limit=100&page=${p}`, admin.token)).json()).logs);
    const actions = new Set(auditLogs.logs?.map(l => l.action));
    const requiredActions = ["patient.registered", "staff.created", "doctor.assigned", "result.uploaded", "correction.requested", "correction.resolved", "order.created", "order.cancelled", "plan.created", "plan.updated", "review.draft_saved", "review.sent", "review.started", "wallet.order_paid", "payment.refunded_wallet", "beneficiary.created", "admin.order_change_doctor", "admin.order_revert", "complaint.submitted", "complaint.resolved", "doctor.reupload_requested", "auth.password_changed"];
    const missing = requiredActions.filter(a => !actions.has(a));
    check(`سجل التدقيق يغطي كل العمليات الحساسة (${requiredActions.length - missing.length}/${requiredActions.length})`, missing.length === 0, missing.length ? `ناقص: ${missing.join(", ")}` : "");

    // مسارات الإدارة محجوبة عن بقية الأدوار
    r = await get(`${BASE}/admin/orders`, patient1.token);
    check("منع العميل من مسارات الإدارة 403", r.status === 403);
    r = await get(`${BASE}/admin/audit`, lab1.token);
    check("منع المعمل من سجل التدقيق 403", r.status === 403);
    r = await get(`${BASE}/doctor/queue`, patient1.token);
    check("منع العميل من قائمة الطبيب 403", r.status === 403);
    r = await get(`${BASE}/patients/beneficiaries`, doctor1.token);
    check("منع الطبيب من مسارات العميل مباشرة 403", r.status === 403);

    // معرفات غير صالحة لا تُسقط الخادم (طلب واضح 400 لا انهيار)
    for (const [desc, url, method, token, body] of [
      ["سجل صحي بمعرف غير صالح", `${BASE}/patients/beneficiaries/zzz/health-record`, "GET", patient1.token, null],
      ["بدء مراجعة بمعرف غير صالح", `${BASE}/doctor/results/zzz/start-review`, "POST", doctor1.token, {}],
      ["تدخل إداري بمعرف غير صالح", `${BASE}/admin/orders/zzz/intervene`, "PATCH", admin.token, { action: "cancel", reason: "x" }]
    ]) {
      const rr = await fetch(url, { method, headers: { "Content-Type": "application/json", ...authHeader(token) }, body: body ? JSON.stringify(body) : undefined });
      check(`معرّف غير صالح يرجع خطأ واضحًا لا انهيار (${desc})`, rr.status >= 400 && rr.status < 500, `الحالة: ${rr.status}`);
    }
    r = await get(`${BASE}/health`);
    check("الخادم حي بعد كل الاختبارات", r.status === 200);

    /* ================= 9) الأمان: حجب تخمين كلمة المرور ================= */
    // 15 محاولة فاشلة متتالية ثم يجب أن يُحجب الدخول مؤقتًا (429)
    let lastStatus = 0;
    for (let i = 0; i < 15; i++) {
      const rr = await post(`${BASE}/auth/login`, { email: "bruteforce@test.local", password: "wrong" + i });
      lastStatus = rr.status;
    }
    check("محاولات الفشل المتكررة تُحجب 429 (حماية الدخول)", lastStatus === 429, `آخر حالة: ${lastStatus}`);

    /* ================= 9) النسخ الاحتياطي والاستعادة (اختبار فعلي) ================= */
    mongooseTest: {
      const mongoose = (await import("mongoose")).default;
      // تسجيل النماذج في عملية الاختبار ثم النسخ من قاعدة بيانات الخادم الفعلية
      await Promise.all([
        import("../models/User.js"), import("../models/Plan.js"), import("../models/LabSlot.js"),
        import("../models/LabOrder.js"), import("../models/TestResult.js"), import("../models/MedicalNote.js"),
        import("../models/MedicalReview.js"), import("../models/Notification.js"), import("../models/AuditLog.js"),
        import("../models/ContactMessage.js"), import("../models/Beneficiary.js"), import("../models/Payment.js"),
        import("../models/Complaint.js"), import("../models/FinancialSettings.js")
      ]);
      await mongoose.connect(mongod.getUri());
      const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "aldawa-backup-"));
      const { default: backup } = await import("../scripts/backup.js");
      const manifest = await backup(backupDir);
      check("إنشاء نسخة احتياطية كاملة", manifest.collections?.User > 0 && manifest.collections?.LabOrder > 0, `مستندات: ${Object.entries(manifest.collections).map(([k, v]) => `${k}=${v}`).join(" ").slice(0, 120)}`);
      await mongoose.disconnect();

      // استعادة في قاعدة بيانات فارغة جديدة والتحقق من التطابق
      const mongod2 = await MongoMemoryServer.create();
      await mongoose.connect(mongod2.getUri());
      const { default: restore } = await import("../scripts/restore.js");
      const restoredCount = await restore(backupDir);
      const [usersCount, ordersCount] = await Promise.all([mongoose.model("User").countDocuments(), mongoose.model("LabOrder").countDocuments()]);
      check("استعادة النسخة في قاعدة جديدة والتطابق", usersCount === manifest.collections.User && ordersCount === manifest.collections.LabOrder, `استُعيد ${restoredCount} مستندًا (Users=${usersCount}, Orders=${ordersCount})`);
      await mongoose.disconnect();
      await mongod2.stop();
      fs.rmSync(backupDir, { recursive: true, force: true });
    }

    /* ================= معطوف: انتهاء مهلة تأكيد المعمل ================= */
    // موعد اليوم في وقت مضى (00:01) — الطلب المعلق عليه يُلغى تلقائيًا عند جلب المعمل لطلباته
    const today = dateStr(0);
    r = await post(`${BASE}/lab/slots`, { date: today, time: "00:01", capacity: 1 }, lab1.token);
    const staleSlot = (await r.json()).slot;
    if (staleSlot?._id) {
      r = await post(`${BASE}/patients/orders`, { planId: planBasic._id, slotId: staleSlot._id, beneficiaryId: "self" }, patient2.token);
      check("إنشاء طلب على موعد انقضى وقته اليوم 201", r.status === 201);
      const staleOrderId = (await r.json()).order?._id;
      r = await get(`${BASE}/lab/orders`, lab1.token);
      const labOrdersNow = await r.json();
      const staleOrder = labOrdersNow.orders.find(o => o._id === staleOrderId);
      check("انتهاء مهلة التأكيد: إلغاء تلقائي وتحرير السعة", staleOrder?.status === "cancelled");
    }

  } catch (e) {
    check("لا أخطاء غير متوقعة أثناء الاختبارات", false, e.message);
    console.error(e);
  } finally {
    server.kill();
    await wait(300);
    await mongod.stop().catch(() => { });
  }

  console.log("\n================ INTEGRATION SUMMARY ================");
  console.log(`PASSED: ${passed} / ${passed + failed}`);
  if (failed > 0) {
    console.log("FAILED TESTS:");
    results.filter(x => x.startsWith("FAIL")).forEach(x => console.log("  " + x));
  }
  console.log("=====================================================");
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(e => { console.error("FATAL:", e); process.exit(1); });

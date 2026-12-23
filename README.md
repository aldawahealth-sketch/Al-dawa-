# AL DAWA — Full-stack medical follow-up platform

A runnable platform for early-screening workflow organization and health follow-up connecting **patients, laboratories, doctors, and admins**. It is **not** a diagnostic system — medical review responsibility stays with the licensed doctor.

## Stack
- Frontend: React + Vite + JavaScript + Bootstrap + React Router
- Backend: Node.js + Express + MongoDB + Mongoose
- Auth: JWT (versioned sessions) + bcrypt
- Lab reports: Multer file upload (PDF signature-verified), private authenticated download endpoint
- Rate limiting on sensitive endpoints (in-memory sliding window)

## Roles
- `patient`: public self-registration; manages family beneficiaries with independent health profiles; books packages for any beneficiary at any active lab; views own/family results, medical reviews, corrections; can reschedule or cancel; submits complaints and escalations.
- `admin`: seeded by the operator; creates doctor / laboratory / admin-staff accounts (temporary password + forced change); assigns patients to doctors (and per-order doctor overrides); manages plans with full financial fields, orders with documented interventions (change lab/doctor/slot, revert, cancel), complaints, messages, reports, financial settings, settlements and the full AuditLog; activates/deactivates accounts.
- `doctor`: sees only assigned patients/orders; review queue (pending / in-progress / critical / follow-ups); opens original lab PDF; writes medical review (notes, recommendations, follow-up plan, follow-up date); saves drafts; approves & sends to patient; requests clarification/re-upload from the lab; full beneficiary health records with value timelines.
- `laboratory`: **multiple labs supported** with full data isolation; publishes slots (capacity/duration/closure); confirms/rejects orders; records attendance and no-shows; approves/rejects reschedules; uploads order results (pending medical review); records payments at attendance with invoices; manages its own packages; resolves corrections with optional corrected versions (old versions preserved); own activity log.

## Operational cycles (all persisted in MongoDB)
1. **Report & review cycle**: patient registers → admin assigns doctor → patient books for a beneficiary → lab confirms → attendance → lab uploads PDF (+ structured values, critical flag) → **result enters medical review workflow** → order doctor notified → doctor reviews (history + comparisons + original PDF) → draft → approve & send → patient sees review with recommendations and follow-up date → correction request reopens the cycle (new review version, old versions preserved).
2. **Booking cycle**: lab (or admin) creates plans with financial fields → lab publishes slots → patient picks lab + plan + beneficiary + slot (**atomic capacity** — concurrency-safe) → confirm → attendance → payment at attendance (invoice issued) → result upload completes order → medical review → health record.
3. **Financial cycle**: per-order financial snapshot at creation (price, lab cost, doctor fee, **12.5% default platform commission** — adjustable, applies to new orders only) → payment at attendance (invoice) **or pre-payment from the patient wallet** (fully ledgered distribution) → refund documented → settlement reports per lab/doctor/platform. **No fake payment gateway** — deposits are credited only after a signed webhook from a real provider or a documented manual admin confirmation.
4. **Wallet cycle**: patient requests a deposit (unique payment reference, no credit until confirmed) → signed HMAC-SHA256 webhook or documented admin confirmation credits the wallet → patient pays orders from wallet (atomic, idempotent, invoice issued) → funds held: lab earnings pending until result upload, doctor fee + platform commission pending until the medical review is approved and sent → releases move earnings to withdrawable balances → lab/doctor request withdrawals (funds frozen) → admin approves with a **real transfer reference** or rejects with a documented reason → full financial separation: customer funds are a liability, platform revenue is recognized commissions only. Every balance change writes an immutable ledger entry (before/after balances, unique reference, actor).
5. **Complaints cycle**: patient submits (category) → admin assigns/processes → documented resolution → patient can escalate → admin re-reviews.

## Family beneficiaries (EHR)
Each account owner can add family members (father/mother/son/daughter/husband/wife) with independent health profiles: blood type, chronic diseases, allergies, medications, family history, minor flag (under 18). Orders, results, and reviews are linked to the correct beneficiary — **a result never appears in another person's record**. Each beneficiary has a long-term health record: all orders, results, reviews, appointments (past/upcoming) and a unified timeline, with value-over-time comparison charts (same test + unit only, no auto-diagnosis).

## Requirements
- Node.js 20+
- MongoDB local or Atlas connection string

## 1) Backend setup
```bash
cd backend
cp .env.example .env
npm install
```
Edit `.env` and set `MONGO_URI`, `JWT_SECRET` (12+ chars), `ADMIN_EMAIL`, `ADMIN_PASSWORD`.
Then create the first admin:
```bash
npm run seed:admin
npm run dev
```
Backend runs at `http://localhost:5000`. On boot, an **idempotent migration** backfills legacy data (slot counters, order doctors, beneficiary links, financial snapshots). Disable with `AUTO_MIGRATE=off`.

Run the full integration suite (**146 tests** on a real embedded MongoDB — no `.env` needed — includes concurrency, backup/restore and rate-limit tests):
```bash
npm run test:integration
```
Run the wallet suite (**78 tests**: deposits + webhook signatures + replays, wallet payments, concurrency double-pay/double-withdraw, refunds, commission distribution, earnings release, withdrawals, settlements, IDOR isolation, financial report and the full 19-step operational journey):
```bash
npm run test:wallet
```
Run the financial-integrity suite (**49 tests**): ledger↔balance reconciliation (incl. tamper detection), mid-operation failure reversal, idempotency-key rejection, distribution-sum invariant, model-level ledger immutability, automatic documented refunds on patient-cancel/no-show/admin-cancel (with double-refund prevention), Paymob HMAC-SHA512 webhook acceptance/rejection, and **real multi-document transactions verified on a single-node replica set**:
```bash
npm run test:integrity
```

### Financial integrity architecture
- **Dual-mode atomicity**: at boot the wallet service probes the deployment once — on a **replica set** every financial flow (wallet payment + invoice + payment record, distribution, releases, withdrawals, refunds) runs inside one `session.withTransaction`; on standalone MongoDB it falls back to a **fail-safe Saga** (per-operation conditional atomic updates + documented reversals). The active mode is logged at startup — no false atomicity claims.
- **Append-only ledger enforced at model level**: Mongoose pre-hooks reject any update/delete on `WalletTransaction` and any direct `$set` on wallet balance fields (service operations use guarded `$inc` only). Corrective actions are always new reversal entries, never edits.
- **Reconciliation tool**: `GET /api/admin/wallet/reconcile` (Admin → الشبكة → المحافظ → مطابقة الأرصدة) recomputes every wallet bucket from the ledger and reports any mismatch with the exact diff — catches direct balance tampering instantly.
- **Automatic documented refunds**: wallet-paid orders that are cancelled (by patient / lab rejection / no-show / admin) before service delivery are auto-refunded with a full ledgered reversal; double refunds are impossible (atomic payment-status flip).
- **Distribution invariant**: lab net + doctor fee + commission must equal the paid amount exactly, verified on every wallet payment.

### Payment gateway (configurable, real — no simulation)
**Paymob (Egypt)** is fully integrated per the provider's docs: deposit creation calls auth → order → payment-key → returns the hosted **payment page URL** to the client, and the webhook verifies Paymob's **HMAC-SHA512** signature (timing-safe) over the provider's canonical field order. Any other provider name uses the generic **HMAC-SHA256** scheme (`paymentRef|amountPiast|status|providerRef`).
```bash
# .env — all optional; without keys the platform runs documented manual bank-transfer confirmation
PAYMENT_GATEWAY_PROVIDER=paymob
PAYMOB_API_KEY=<from dashboard.paymob.com>
PAYMOB_INTEGRATION_ID=<integration id>
PAYMOB_IFRAME_ID=<iframe id>
PAYMOB_HMAC_SECRET=<webhook HMAC secret>   # webhook → https://<domain>/api/wallet/webhook
# Generic provider alternative:
PAYMENT_GATEWAY_PROVIDER=customname
WALLET_WEBHOOK_SECRET=<random secret>      # Signature = hex(HMAC_SHA256(secret, "paymentRef|amountPiast|status|providerRef"))
```
Setup steps: create a Paymob merchant account → activate a payment integration → copy the four values above → register the webhook URL. **No balance is ever credited without a correctly-signed provider confirmation** (or a documented admin confirmation).

Backup & restore (JSON snapshots of every collection, hidden fields included):
```bash
node scripts/backup.js                 # → backups/<timestamp>/
node scripts/restore.js backups/<timestamp>   # into MONGO_URI database
```
Recommended cron: `0 2 * * * cd /path/to/backend && node scripts/backup.js`.

## 2) Frontend setup
```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in dist/
```

## 3) Demo environment (real data, in-memory DB)
```bash
cd backend && npm run demo
```
Seeded accounts (email / password):
- `admin@aldawa.local / AdminPass123!`
- `doctor@aldawa.local / Doctor1234!` (باطنة وأمراض دم) — `doctor2@aldawa.local / Doctor2345!`
- `lab@aldawa.local / Lab1234567!` — `lab2@aldawa.local / Lab2345678!` (second lab)
- `patient@aldawa.local / Patient123!` (family beneficiaries: father + minor son; completed order with paid invoice and approved medical review; pending order at lab 2; critical result awaiting review; complaint in progress)

## Security & compliance notes (deployment responsibility)
- All endpoints role-protected; horizontal isolation tested (patients/beneficiaries/labs/orders).
- PDFs never served statically; downloads verify ownership; path-traversal protected.
- Failed-login lockout (15 failures/10 min), registration/contact/upload rate limits.
- JWT sessions are **invalidated on password change** (tokenVersion) — clients receive a fresh token.
- Security headers set (nosniff, frame-deny, referrer-policy, permissions-policy). Add HTTPS at the proxy in production.
- Data retention & backups: schedule `scripts/backup.js`, keep off-site copies, test restores periodically.
- Egypt PDPL 151/2020: medical data is sensitive data — obtain explicit consent, minimize collection, appoint a data controller, and have a specialized legal review before production launch.
- For multi-instance deployment, move the rate limiter to Redis.

## Limits (honest)
- Electronic payment gateway: integration-ready and signed-webhook-verified, but **inactive until real provider keys are configured** (no fake credits, no fake payouts — manual bank-transfer confirmation with documented reason is supported meanwhile).
- Cash-at-attendance payments are recorded with invoices and reports (not wallet-ledgered) — platform commission on cash orders is tracked in reports/settlements only.
- SMS/email notifications not integrated (in-app notifications only).
- Uploads stored on local disk — move to private object storage (S3-compatible) at scale.

---

## تحديثات الدفع اليدوي والأمان (آخر مراحل التطوير)

### الدفع اليدوي الموثق (المرحلة 1)
- **قنوات الدفع** (فودافون كاش / إنستاباي / الحساب البنكي) تُضبط من الإدارة: تبويب "قنوات الدفع" في المحافظ والمالية (`PATCH /api/admin/financial/channels`). لا تُعرض للعميل إلا القناة المفعّلة المملوءة الرقم — **لا قيم افتراضية وهمية**.
- **الشحن اليدوي**: العميل يختار القناة ويكتب رقم التحويل ويرفع صورة الإيصال (`POST /api/wallet/deposits/manual` — JPG/PNG/WEBP/PDF حتى 8MB، النوع يفحص من محتوى الملف Magic Bytes).
- **رقم التحويل لا يُقبل مرتين**: فهرس فريد جزئي على `transferRef` للحالات pending/paid (الطلب المرفوض يسمح بطلب تصحيحي بنفس الرقم).
- **الإيصال خاص**: `GET /api/wallet/deposits/:id/receipt` لصاحب الطلب والإدارة فقط (403 لغيرهما، بلا كاش مشترك).
- **موافقة الإدارة**: تأكيد موثق يضيف الرصيد مرة واحدة (تبديل ذري pending→paid)، والرفض لا يضيف شيئًا. لا تأكيد لطلب يدوي بلا إيصال ورقم تحويل.

### قبل الإطلاق (المرحلة 2)
- زر تسجيل خروج ظاهر على الموبايل + قائمة لوحة تحكم مطوية (زر برجر).
- إزالة الأسعار الوهمية من الرئيسية — تظهر الباقات الفعلية فقط.
- **نسيت كلمة السر** بالبريد (رمز مُجزأ SHA-256 صالح ساعة، رد موحد لا يكشف وجود الحساب، إبطال كل الجلسات عند التعيين) + **تأكيد البريد** عند التسجيل (24 ساعة) عبر SMTP أو سجل التطوير.
- **صفحة سياسة الخصوصية** + موافقة إلزامية عند التسجيل.
- تحديث المكتبات: mongoose 9 وreact-router-dom 7 (إصلاح توافق hooks) — **صفر ثغرات** في npm audit للطرفين.
- **فحص محتوى الـPDF**: توقيع %PDF- + %%EOF + كائنات فعلية — الملفات المزوّرة تُرفض وتُحذف.
- **نسخ احتياطي يومي** (`BACKUP_DAILY=on`) لقاعدة البيانات + أرشفة مجلد uploads (التخزين الدائم للتقارير) مع تدوير 7 نسخ — جرب الاسترجاع فعليًا على قاعدة اختبار.
- **تحقق بخطوتين للأدمن** (TOTP RFC 6238 بلا اعتماديات): سر مشفر AES-256-GCM، رموز استرداد لمرة واحدة، إدارة كاملة من صفحة "أمان الحساب".

### الشكل (المرحلة 3)
- `bootstrap.rtl.min.css` بدل النسخة LTR.
- شبكة الخدمات: 5 كروت متساوية في الصف.
- تكبير وتغميق النصوص الرمادية في كل الموقع.
- كروت الباقات: مميزات الباقة + زر "اشترك الآن".
- ترجمة patient في جدول الأدمن إلى "مريض".

### التقوية (المرحلة 4)
- **الإشعارات داخل المنصة فقط** (لا واتساب/SMS): اختبار شامل يتحقق وصول إشعارات الحجز والشحن (قبول/رفض) والنتيجة ومراجعة الطبيب لصاحبها، مع عزل تام بين الحسابات. **شارة عدد غير المقروء** على أيقونة الإشعارات (جانبية + هيدر) تتحدث كل دقيقة.
- **الدخول برقم الموبايل** أو البريد (مطابقة مرنة 01x / +20 / 0020).
- **زر دعم واتساب** يظهر فقط عند ضبط `VITE_SUPPORT_WHATSAPP` (لا رقم وهمي).
- **PWA**: manifest عربي RTL + service worker يكاش الأصول الثابتة فقط — **كل نداءات الـAPI (البيانات الطبية) شبكة مباشرة بلا أي تخزين على الجهاز**.
- **Sentry** عبر `VITE_SENTRY_DSN` مع تجريد كامل (لا PII، لا breadcrumbs، لا بيانات مرضى).
- **GitHub Actions** (`.github/workflows/ci.yml`): كل اختبارات الـbackend + بناء الواجهة + اختبارات دخان الواجهة.
- **الجلسة في كوكي httpOnly** موقّع HMAC (مع استمرار دعم Bearer للتوافق) + **حماية CSRF** Double-Submit (X-CSRF-Token) — كل POST بالكوكيز بلا ترويسة CSRF يُرفض 403. تسجيل الخروج يمسح الكوكيز من الخادم.
- **تقسيم حزمة JS**: vendor-react / vendor-icons / vendor-http منفصلة (543KB → 181KB + 316KB + 25KB + 60KB).
- **تنسيق ملفات الواجهة** بـ Prettier.

### اختبارات (كلها خضراء)
| الاختبار | الأمر | النتيجة |
| --- | --- | --- |
| الاندماج الشامل | `npm run test:integration` | 146/146 |
| المحفظة المالية | `npm run test:wallet` | 78/78 |
| السلامة المالية | `npm run test:integrity` | 50 |
| الدفع اليدوي | `npm run test:manual-deposit` | 35/35 |
| المصادقة المتقدمة + موبايل + CSRF | `npm run test:auth` | 41/41 |
| الإشعارات | `npm run test:notifications` | 17/17 |
| Paymob بمفاتيح اختبار (sandbox محلي) | `npm run test:paymob` | 16/16 |
| الدورة التشغيلية الكاملة | `npm run test:full-cycle` | 34/34 |
| دخان الواجهة | `npm run test:ui` (frontend) | 52/52 |

### ربط Paymob — تم إصلاحه وتجربته
- **إصلاح الـWebhook**: بيانات العملية تُقرأ الآن من `req.body.obj` والتوقيع (HMAC-SHA512) من `req.query.hmac` — كما ترسله Paymob فعليًا (مع دعم احتياطي للنمط المسطح القديم). الفائدة: الرصيد يُضاف تلقائيًا بعد الدفع الفعلي.
- **التجربة بمفاتيح الاختبار** (`npm run test:paymob`): مزود Paymob محلي (sandbox) بنفس مسارات المزود الثلاثة (auth/tokens ← ecommerce/orders ← acceptance/payment_keys) — دورة كاملة: طلب شحن ← جلسة دفع حقيقية ورابط iframe ← إتمام الدفع ← Webhook بالصيغة الحقيقية ← الرصيد يُضاف مرة واحدة، مع كل الحمايات (توقيع فاسد 401، إعادة إرسال بلا مضاعفة، مبلغ غير مطابق 409، فشل دفع بلا رصيد، مفتاح API مرفوض 502 برسالة واضحة).
- **الدورة التشغيلية الكاملة** (`npm run test:full-cycle`): شحن 1000 ج عبر Paymob ← باقة 800 ج (عمولة 100 + أتعاب طبيب 120 + صافي معمل 580) ← حجز ← تأكيد المعمل ← دفع من المحفظة بفاتورة ← حضور ← رفع نتيجة PDF ← تحرير مستحق المعمل 580 ← مراجعة الطبيب واعتمادها ووصولها للعميل ← تحرير أتعاب الطبيب 120 ← سحب المعمل (تجميد ← صرف بمرجع تحويل ← منع الصرف مرتين) ← سحب الطبيب (رفض وإعادة ← طلب ثانٍ ← صرف) ← إشعارات كل الأطراف ← مطابقة مالية نهائية ناجحة.
- **التشغيل في الإنتاج**: ضع مفاتيحك الحقيقية (PAYMOB_API_KEY / PAYMOB_INTEGRATION_ID / PAYMOB_IFRAME_ID / PAYMOB_HMAC_SECRET) و`PAYMENT_GATEWAY_PROVIDER=paymob`، وأضف Webhook في لوحة Paymob إلى `/api/wallet/webhook`. بدون مفاتيح: يعمل الدفع اليدوي الموثق بالكامل.
- التجربة ضد sandbox Paymob الحقيقي (accept.paymob.com) تحتاج مفاتيح حسابك التجريبي — الكود جاهز، والاختبار المحلي يغطي نفس المسار والسلوك بالكامل.

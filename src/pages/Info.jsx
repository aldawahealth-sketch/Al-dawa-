import { useState, useEffect } from "react";
import api from "../api";
import {
  ShieldCheck,
  HeartPulse,
  Users,
  Mail,
  MapPin,
  Phone,
} from "lucide-react";
// hook صغير للتنفيذ مرة واحدة عند التحميل (صفحات الرموز القادمة من الرابط)
const useEffectOnce = (fn) => {
  useEffect(() => {
    fn();
  }, []);
};
import { useAuth } from "../context/AuthContext";
export function About() {
  return (
    <div className="info-page container">
      <span className="eyebrow">عن منصة الدواء</span>
      <h1>
        التقنية في خدمة <em>المتابعة الصحية</em>
      </h1>
      <p className="lead">
        AL DAWA مساحة رقمية لتنظيم بيانات الفحوصات ونتائجها ومتابعة المريض مع
        الطبيب المسؤول، بهدف تسهيل الوصول للمعلومات ودعم رحلة الرعاية.
      </p>
      <div className="row g-4 mt-4">
        {[
          [
            ShieldCheck,
            "الخصوصية",
            "صلاحيات منفصلة تحافظ على وصول كل مستخدم إلى ما يخصه.",
          ],
          [
            HeartPulse,
            "المتابعة",
            "سجل منظم يساعد على مراجعة المعلومات الصحية.",
          ],
          [
            Users,
            "التعاون",
            "مساحة تربط المريض والطبيب والمعمل ضمن سير عمل واضح.",
          ],
        ].map(([I, t, d]) => (
          <div className="col-md-4" key={t}>
            <div className="service-card">
              <div className="service-icon">
                <I />
              </div>
              <h5>{t}</h5>
              <p>{d}</p>
            </div>
          </div>
        ))}
      </div>
      <div className="disclaimer mt-5">
        <ShieldCheck />
        <p>
          المنصة لا تشخّص الأورام ولا تحدد احتمالية الإصابة. القرارات المتعلقة
          بالفحوصات والتشخيص والعلاج يجب أن تتم مع مختص طبي.
        </p>
      </div>
    </div>
  );
}
export function Contact() {
  const [form, setForm] = useState({
      name: "",
      email: "",
      subject: "",
      message: "",
    }),
    [msg, setMsg] = useState(""),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      const r = await api.post("/contact", form);
      setMsg(r.data.message || "تم إرسال رسالتك");
      setForm({ name: "", email: "", subject: "", message: "" });
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر إرسال الرسالة");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="info-page container">
      <span className="eyebrow">تواصل معنا</span>
      <h1>
        يسعدنا <em>سماعك</em>
      </h1>
      <p className="lead">
        اكتب رسالتك وسيتم حفظها ليتمكن فريق الإدارة من مراجعتها.
      </p>
      {msg && <div className="alert alert-success">{msg}</div>}
      {err && <div className="alert alert-danger">{err}</div>}
      <form className="panel mt-4" onSubmit={submit}>
        <div className="row g-3">
          <div className="col-md-6">
            <label className="form-label">الاسم</label>
            <input
              aria-label="الاسم"
              className="form-control"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="col-md-6">
            <label className="form-label">البريد الإلكتروني</label>
            <input
              aria-label="البريد الإلكتروني"
              className="form-control"
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div className="col-12">
            <label className="form-label">عنوان الرسالة</label>
            <input
              aria-label="عنوان الرسالة"
              className="form-control"
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value })}
            />
          </div>
          <div className="col-12">
            <label className="form-label">الرسالة</label>
            <textarea
              aria-label="الرسالة"
              className="form-control"
              rows="5"
              required
              value={form.message}
              onChange={(e) => setForm({ ...form, message: e.target.value })}
            />
          </div>
          <div className="col-12">
            <button className="btn btn-primary" disabled={busy}>
              {busy ? "جارٍ الإرسال..." : "إرسال الرسالة"}
            </button>
          </div>
        </div>
      </form>
      <div className="row g-4 mt-3">
        {import.meta.env.VITE_SUPPORT_EMAIL && (
          <div className="col-md-4">
            <div className="contact-card">
              <Mail />
              <h5>البريد الإلكتروني</h5>
              <p>
                <a href={`mailto:${import.meta.env.VITE_SUPPORT_EMAIL}`}>
                  {import.meta.env.VITE_SUPPORT_EMAIL}
                </a>
              </p>
            </div>
          </div>
        )}
        {import.meta.env.VITE_SUPPORT_PHONE && (
          <div className="col-md-4">
            <div className="contact-card">
              <Phone />
              <h5>الهاتف</h5>
              <p dir="ltr">{import.meta.env.VITE_SUPPORT_PHONE}</p>
            </div>
          </div>
        )}
        <div className="col-md-4">
          <div className="contact-card">
            <MapPin />
            <h5>الموقع</h5>
            <p>خدمة رقمية</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ===== نسيان كلمة المرور / إعادة التعيين / تأكيد البريد ===== */
export function ForgotPassword() {
  const [email, setEmail] = useState(""),
    [msg, setMsg] = useState(""),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      const r = await api.post("/auth/forgot-password", { email });
      setMsg(r.data.message || "إن كان البريد مسجلًا فستصلك رسالة الاستعادة");
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر إرسال طلب الاستعادة");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="info-page container">
      <div className="auth-form-card mx-auto">
        <h2>استعادة كلمة المرور</h2>
        <p className="auth-desc">
          اكتب بريدك المسجل وستصلك رسالة برابط إعادة التعيين (صالح ساعة واحدة).
        </p>
        {msg && <div className="notice notice-success">{msg}</div>}
        {err && <div className="notice notice-error">{err}</div>}
        <form onSubmit={submit}>
          <label className="form-label">البريد الإلكتروني</label>
          <input
            aria-label="البريد الإلكتروني"
            className="form-control"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.com"
          />
          <button className="btn btn-primary w-100 mt-3" disabled={busy}>
            {busy ? "جارٍ الإرسال..." : "إرسال رابط الاستعادة"}
          </button>
        </form>
        <p className="auth-switch">
          <a href="/login">العودة لتسجيل الدخول</a>
        </p>
      </div>
    </div>
  );
}
export function ResetPassword() {
  const [form, setForm] = useState({ token: "", newPassword: "" }),
    [msg, setMsg] = useState(""),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  const params = new URLSearchParams(window.location.search);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  useEffectOnce(() => set("token", params.get("token") || ""));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      const r = await api.post("/auth/reset-password", form);
      setMsg(r.data.message || "تم تغيير كلمة المرور");
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر إعادة التعيين");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="info-page container">
      <div className="auth-form-card mx-auto">
        <h2>تعيين كلمة مرور جديدة</h2>
        <p className="auth-desc">
          أدخل كلمة المرور الجديدة لإتمام الاستعادة — تُبطل كل الجلسات المفتوحة
          تلقائيًا.
        </p>
        {msg && <div className="notice notice-success">{msg}</div>}
        {err && <div className="notice notice-error">{err}</div>}
        <form onSubmit={submit}>
          <label className="form-label">
            كلمة المرور الجديدة (8 أحرف على الأقل)
          </label>
          <input
            aria-label="كلمة المرور الجديدة (8 أحرف على الأقل)"
            className="form-control"
            type="password"
            minLength="8"
            required
            value={form.newPassword}
            onChange={(e) => set("newPassword", e.target.value)}
          />
          <input type="hidden" value={form.token} readOnly />
          <button
            className="btn btn-primary w-100 mt-3"
            disabled={busy || !form.token}
          >
            {busy ? "جارٍ الحفظ..." : "حفظ كلمة المرور الجديدة"}
          </button>
          {!form.token && (
            <div className="notice notice-error mt-3">
              رمز الاستعادة مفقود من الرابط — افتح الرابط كاملًا من رسالة البريد.
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
export function VerifyEmail() {
  const [state, setState] = useState("pending"),
    [message, setMessage] = useState("");
  useEffectOnce(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) {
      setState("error");
      setMessage("رمز التأكيد مفقود من الرابط");
      return;
    }
    api
      .post("/auth/verify-email", { token })
      .then((r) => {
        setState("ok");
        setMessage(r.data.message || "تم تأكيد بريدك الإلكتروني");
      })
      .catch((ex) => {
        setState("error");
        setMessage(ex.response?.data?.message || "تعذر تأكيد البريد");
      });
  });
  return (
    <div className="info-page container">
      <div className="auth-form-card mx-auto">
        <h2>تأكيد البريد الإلكتروني</h2>
        {state === "pending" && (
          <div className="notice notice-info">جارٍ التحقق من رمز التأكيد...</div>
        )}
        {state === "ok" && (
          <>
            <div className="notice notice-success">{message}</div>
            <a className="btn btn-primary mt-2" href="/dashboard">
              الذهاب إلى لوحة التحكم
            </a>
          </>
        )}
        {state === "error" && (
          <>
            <div className="notice notice-error">{message}</div>
            <a className="auth-switch d-block mt-3" href="/login">
              العودة لتسجيل الدخول
            </a>
          </>
        )}
      </div>
    </div>
  );
}

/* ===== سياسة الخصوصية وموافقة المستخدم ===== */
export function PrivacyPolicy() {
  return (
    <div className="info-page container">
      <span className="eyebrow">الخصوصية والشفافية</span>
      <h1>
        سياسة <em>الخصوصية</em>
      </h1>
      <p className="lead">
        توثق هذه السياسة كيف تجمع منصة الدواء بياناتك وتستخدمها وتحميها، وما هي
        حقوقك تجاهها.
      </p>
      <div className="panel mt-4 privacy-policy">
        <h5>1) البيانات التي نجمعها</h5>
        <p>
          نجمع بيانات الحساب الأساسية (الاسم، البريد الإلكتروني، رقم الهاتف،
          العمر، النوع)، وبيانات المستفيدين الذين تضيفهم لأسرتك، والبيانات
          الصحية التي تُرفع داخل المنصة (نتائج التحاليل، تقارير PDF، القيم
          المرجعية، الملاحظات الطبية)، والبيانات المالية المرتبطة بمحفظتك (طلبات
          الشحن، الإيصالات، الفواتير، حركات الدفتر) — كل ذلك لأغراض تقديم الخدمة
          فقط.
        </p>
        <h5>2) من يصل إلى بياناتك</h5>
        <p>
          تُطبق صلاحيات صارمة لكل دور: تقريرك الطبي يظهر لك وللمعمل الذي رفعه
          وللطبيب المسؤول عن متابعتك فقط، وصورة إيصال الشحن يراها صاحبها
          والإدارة المالية فقط، ولا يمكن لأي مستخدم آخر الوصول إليها. تُسجل كل
          العمليات الحساسة في سجل تدقيق غير قابل للتعديل (من فعل ماذا ومتى).
        </p>
        <h5>3) أمان البيانات</h5>
        <p>
          كلمات المرور تُخزن مشفرة (bcrypt) ولا تُخزن كلمات المرور أو رموز
          الاستعادة بشكل صريح أبدًا. الاتصال محمي، ورموز الجلسات قصيرة الأجل،
          والتقارير الطبية تُخدم عبر مسارات محمية تتحقق من صلاحية الطلب قبل أي
          تنزيل. نسخ احتياطية يومية مشفرة التخزين تُحفظ في بيئة الخادم فقط.
        </p>
        <h5>4) مشاركة البيانات مع أطراف ثالثة</h5>
        <p>
          لا تُباع بياناتك ولا تُشارك لأي غرض تسويقي. عند تفعيل بوابات الدفع
          الإلكتروني تُشارك فقط الحد الأدنى اللازم لإتمام العملية المالية (المبلغ
          والمرجع) مع مزود الدفع، ودون أي بيانات طبية. لا نضيف واتساب أو SMS؛
          الإشعارات داخل المنصة فقط.
        </p>
        <h5>5) حقوقك</h5>
        <p>
          يمكنك تعديل بيانات ملفك ومستفيديك في أي وقت، وطلب حذف الحساب عبر الدعم
          — مع بقاء السجلات المالية والطبية اللازمة للامتثال المحاسبي مدة
          الاحتفاظ القانونية. يمكنك سحب موافقتك على هذه السياسة بوقف استخدام
          الخدمة.
        </p>
        <h5>6) ملفات تعريف الارتباط والتخزين المحلي</h5>
        <p>
          نستخدم فقط ما يلزم لعمل الجلسة (رمز الدخول) — لا إعلانات ولا تتبع
          خارجي. تطبيق الويب (PWA) لا يخزن أي بيانات طبية على جهازك.
        </p>
      </div>
      <div className="notice notice-info mt-3">
        بإنشاء حسابك في منصة الدواء أو استخدامك للخدمة فأنت توافق على هذه
        السياسة وعلى معالجة بياناتك للأغراض الموضحة أعلاه.
      </div>
    </div>
  );
}

/* ===== إدارة التحقق بخطوتين (أدمن) ===== */
export function AdminSecurity() {
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(null);
  const [pwd, setPwd] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const { user } = useAuth();
  const startSetup = async () => {
    setMsg("");
    setErr("");
    try {
      const r = await api.post("/auth/2fa/setup", {});
      setSetup(r.data);
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر بدء التهيئة");
    }
  };
  const enable = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      const r = await api.post("/auth/2fa/enable", { code });
      setRecovery(r.data.recoveryCodes || []);
      setSetup(null);
      setCode("");
      setMsg(r.data.message || "تم تفعيل التحقق بخطوتين");
    } catch (ex) {
      setErr(ex.response?.data?.message || "الرمز غير صحيح");
    } finally {
      setBusy(false);
    }
  };
  const disable = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      const r = await api.post("/auth/2fa/disable", { password: pwd });
      setPwd("");
      setMsg(r.data.message || "تم التعطيل");
    } catch (ex) {
      setErr(ex.response?.data?.message || "كلمة المرور غير صحيحة");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="info-page container">
      <div className="auth-form-card mx-auto">
        <h2>أمان الحساب — التحقق بخطوتين</h2>
        <p className="auth-desc">
          حماية إضافية لحساب الإدارة: رمز من تطبيق المصادقة عند كل تسجيل دخول.
        </p>
        <Notice2 msg={msg} err={err} />
        {user?.twoFactorEnabled && !recovery ? (
          <>
            <div className="notice notice-success">
              التحقق بخطوتين مفعّل على حسابك.
            </div>
            <form onSubmit={disable}>
              <label className="form-label">كلمة المرور (لتعطيل الحماية)</label>
              <input
                aria-label="كلمة المرور (لتعطيل الحماية)"
                className="form-control mb-3"
                type="password"
                required
                value={pwd}
                onChange={(e) => setPwd(e.target.value)}
              />
              <button className="btn btn-outline-danger" disabled={busy}>
                تعطيل التحقق بخطوتين
              </button>
            </form>
          </>
        ) : !setup && !recovery ? (
          <>
            <div className="notice">
              التحقق بخطوتين غير مفعّل على حسابك — يُنصح بتفعيله لحسابات الإدارة.
            </div>
            <button className="btn btn-primary" onClick={startSetup}>
              بدء التهيئة
            </button>
          </>
        ) : null}
        {setup && (
          <div className="mt-3">
            <div className="notice notice-info">{setup.message}</div>
            <div className="d-flex align-items-center gap-2 mb-2">
              <b>المفتاح اليدوي:</b>
              <bdi className="channel-number">{setup.secret}</bdi>
              <button
                className="btn btn-sm btn-outline-primary"
                onClick={() => navigator.clipboard?.writeText(setup.secret)}
              >
                نسخ
              </button>
            </div>
            <small className="text-muted d-block mb-3">
              أضف المفتاح في تطبيق المصادقة (Google Authenticator / Authy) ثم
              أدخل الرمز المكون من 6 أرقام.
            </small>
            <form onSubmit={enable}>
              <div className="d-flex gap-2">
                <input
                  aria-label="000000"
                  className="form-control"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength="6"
                  placeholder="000000"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
                <button className="btn btn-primary" disabled={busy}>
                  {busy ? "..." : "تفعيل"}
                </button>
              </div>
            </form>
          </div>
        )}
        {recovery && (
          <>
            <div className="notice notice-error">
              احفظ رموز الاسترداد الآن — تُعرض مرة واحدة فقط وكل رمز يُستخدم لمرة
              واحدة عند فقد الجهاز.
            </div>
            <div className="recovery-codes">
              {recovery.map((c) => (
                <bdi key={c}>{c}</bdi>
              ))}
            </div>
            <button
              className="btn btn-outline-primary mt-2"
              onClick={() => window.print()}
            >
              طباعة/حفظ
            </button>
          </>
        )}
      </div>
    </div>
  );
}
function Notice2({ msg, err }) {
  return (
    <>
      {msg && <div className="notice notice-success">{msg}</div>}
      {err && <div className="notice notice-error">{err}</div>}
    </>
  );
}

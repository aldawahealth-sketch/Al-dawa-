import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Activity,
  LockKeyhole,
  Mail,
  UserRound,
  Phone,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { Notice } from "../components/UI";
export function Login() {
  const [form, setForm] = useState({ email: "", password: "", totpCode: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [needs2FA, setNeeds2FA] = useState(false);
  const { login } = useAuth();
  const nav = useNavigate();
  const change = (e) => setForm({ ...form, [e.target.name]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(form);
      nav("/dashboard");
    } catch (err) {
      if (err.response?.data?.requires2FA) setNeeds2FA(true);
      setError(err.response?.data?.message || "تعذر تسجيل الدخول");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title="أهلاً بعودتك" desc="سجل الدخول للوصول إلى مساحتك الصحية">
      <Notice message={error} type="error" />
      <form onSubmit={submit}>
        <Field icon={Mail} label="البريد الإلكتروني أو رقم الموبايل">
          <input
            className="form-control"
            name="email"
            type="text"
            autoComplete="username"
            required
            value={form.email}
            onChange={change}
            placeholder="name@example.com أو 01xxxxxxxxx"
          />
        </Field>
        <Field icon={LockKeyhole} label="كلمة المرور">
          <input
            className="form-control"
            name="password"
            type="password"
            required
            value={form.password}
            onChange={change}
            placeholder="أدخل كلمة المرور"
          />
        </Field>
        {needs2FA && (
          <Field icon={ShieldCheck} label="رمز التحقق بخطوتين">
            <input
              className="form-control"
              name="totpCode"
              autoComplete="one-time-code"
              required
              value={form.totpCode}
              onChange={change}
              placeholder="رمز التطبيق أو رمز الاسترداد"
            />
          </Field>
        )}
        <div className="d-flex justify-content-end mb-2">
          <Link className="auth-switch" to="/forgot-password">
            نسيت كلمة السر؟
          </Link>
        </div>
        <button className="btn btn-primary w-100 btn-lg mt-3" disabled={busy}>
          {busy ? "جاري الدخول..." : "تسجيل الدخول"}
        </button>
      </form>
      <p className="auth-switch">
        ليس لديك حساب؟ <Link to="/register">إنشاء حساب مريض</Link>
      </p>
      <p className="auth-hint">
        حسابات الأدمن والطبيب والمعمل ينشئها الأدمن فقط.
      </p>
    </AuthShell>
  );
}
export function Register() {
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    phone: "",
    age: "",
    gender: "",
  });
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { register } = useAuth();
  const nav = useNavigate();
  const change = (e) => setForm({ ...form, [e.target.name]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    if (!agree) {
      setError("يجب الموافقة على سياسة الخصوصية لإكمال التسجيل");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await register({ ...form, age: form.age ? Number(form.age) : undefined });
      nav("/dashboard");
    } catch (err) {
      setError(err.response?.data?.message || "تعذر إنشاء الحساب");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell
      title="أنشئ حسابك الصحي"
      desc="ابدأ بتنظيم معلوماتك ومتابعتك الصحية"
    >
      <Notice message={error} type="error" />
      <form onSubmit={submit}>
        <div className="row g-3">
          <div className="col-12">
            <Field icon={UserRound} label="الاسم بالكامل">
              <input
                className="form-control"
                name="name"
                required
                value={form.name}
                onChange={change}
                placeholder="الاسم بالكامل"
              />
            </Field>
          </div>
          <div className="col-md-6">
            <Field icon={Mail} label="البريد الإلكتروني">
              <input
                className="form-control"
                name="email"
                type="email"
                required
                value={form.email}
                onChange={change}
                placeholder="name@example.com"
              />
            </Field>
          </div>
          <div className="col-md-6">
            <Field icon={Phone} label="رقم الهاتف">
              <input
                className="form-control"
                name="phone"
                value={form.phone}
                onChange={change}
                placeholder="01xxxxxxxxx"
              />
            </Field>
          </div>
          <div className="col-md-6">
            <Field icon={LockKeyhole} label="كلمة المرور">
              <input
                className="form-control"
                name="password"
                type="password"
                minLength="8"
                required
                value={form.password}
                onChange={change}
                placeholder="8 أحرف على الأقل"
              />
            </Field>
          </div>
          <div className="col-md-3">
            <Field label="العمر">
              <input
                className="form-control"
                name="age"
                type="number"
                min="0"
                max="120"
                value={form.age}
                onChange={change}
                placeholder="العمر"
              />
            </Field>
          </div>
          <div className="col-md-3">
            <Field label="النوع">
              <select
                className="form-select"
                name="gender"
                value={form.gender}
                onChange={change}
              >
                <option value="">اختر</option>
                <option value="male">ذكر</option>
                <option value="female">أنثى</option>
                <option value="other">آخر</option>
              </select>
            </Field>
          </div>
        </div>
        <label className="privacy-consent mt-3">
          <input
            type="checkbox"
            checked={agree}
            onChange={(e) => setAgree(e.target.checked)}
          />
          <span>
            <ShieldCheck size={16} /> أقر بموافقتي على{" "}
            <Link to="/privacy-policy">سياسة الخصوصية</Link> ومعالجة بياناتي
            لأغراض الخدمة الطبية الرقمية.
          </span>
        </label>
        <button className="btn btn-primary w-100 btn-lg mt-3" disabled={busy}>
          {busy ? "جاري إنشاء الحساب..." : "إنشاء حساب المريض"}
        </button>
      </form>
      <p className="auth-hint mt-2">
        سيصلك برابط تأكيد البريد الإلكتروني بعد التسجيل — أكّده لضمان وصول
        إشعارات النتائج والاستعادة.
      </p>
      <p className="auth-switch">
        لديك حساب بالفعل؟ <Link to="/login">تسجيل الدخول</Link>
      </p>
    </AuthShell>
  );
}
function Field({ icon: Icon, label, children }) {
  return (
    <label className="field-wrap">
      <span>{label}</span>
      <div className="input-icon">
        {Icon && <Icon size={17} />}
        {children}
      </div>
    </label>
  );
}
function AuthShell({ title, desc, children }) {
  return (
    <div className="auth-page">
      <div className="auth-art">
        <div className="auth-brand">
          <Activity /> AL DAWA
        </div>
        <div>
          <span className="eyebrow">رعايتك تبدأ بالاهتمام</span>
          <h1>
            خطوة صغيرة
            <br />
            نحو متابعة <em>أفضل</em>
          </h1>
          <p>مساحة آمنة لتنظيم رحلتك الصحية ومتابعة تقاريرك.</p>
        </div>
        <div className="auth-art-foot">AL DAWA · HEALTH FOLLOW-UP</div>
      </div>
      <div className="auth-form-side">
        <div className="auth-form-card">
          <div className="auth-logo">
            <span className="brand-mark">
              <Activity />
            </span>
            <b>الدواء</b>
          </div>
          <h2>{title}</h2>
          <p className="auth-desc">{desc}</p>
          {children}
        </div>
      </div>
    </div>
  );
}

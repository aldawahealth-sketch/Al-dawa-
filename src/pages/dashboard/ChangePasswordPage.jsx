import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import api from "../../api";
import { PageTitle, Notice } from "../../components/UI";

export function ChangePasswordPage() {
  const [form, setForm] = useState({ currentPassword: "", newPassword: "" }),
    [msg, setMsg] = useState(""),
    [err, setErr] = useState("");
  const { setUser } = useAuth();
  const submit = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      const r = await api.post("/auth/change-password", form);
      // حفظ التوكن الجديد لأن تغيير كلمة المرور يبطل كل الجلسات القديمة (أمان)
      setUser(r.data.user || (await api.get("/auth/me")).data.user);
      setMsg("تم تغيير كلمة المرور. يمكنك الآن استخدام لوحة التحكم.");
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر تغيير كلمة المرور");
    }
  };
  return (
    <div className="panel" style={{ maxWidth: 650, margin: "30px auto" }}>
      <PageTitle
        title="تغيير كلمة المرور"
        description="لأمان حسابك، غيّر كلمة المرور المؤقتة قبل المتابعة."
      />
      <Notice message={msg} type="success" />
      <Notice message={err} type="error" />
      <form onSubmit={submit}>
        <label className="form-label">كلمة المرور الحالية</label>
        <input
          aria-label="كلمة المرور الحالية"
          className="form-control mb-3"
          type="password"
          required
          value={form.currentPassword}
          onChange={(e) =>
            setForm({ ...form, currentPassword: e.target.value })
          }
        />
        <label className="form-label">
          كلمة المرور الجديدة (8 أحرف على الأقل)
        </label>
        <input
          aria-label="كلمة المرور الجديدة (8 أحرف على الأقل)"
          className="form-control mb-3"
          type="password"
          minLength="8"
          required
          value={form.newPassword}
          onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
        />
        <button className="btn btn-primary">تغيير كلمة المرور</button>
      </form>
    </div>
  );
}

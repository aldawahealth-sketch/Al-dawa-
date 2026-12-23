import { useState, useEffect } from "react";
import api from "../../api";
import { Loading, PageTitle, Notice } from "../../components/UI";

export function PatientProfile() {
  const [p, setP] = useState(null),
    [msg, setMsg] = useState("");
  useEffect(() => {
    api.get("/patients/me").then((r) => setP(r.data.profile));
  }, []);
  if (!p) return <Loading />;
  const save = async (e) => {
    e.preventDefault();
    try {
      const r = await api.patch("/patients/me", {
        name: p.name,
        phone: p.phone,
        age: p.age,
        gender: p.gender,
        bloodType: p.bloodType || "",
        chronicDiseases: p.chronicDiseases || "",
        allergies: p.allergies || "",
        currentMedications: p.currentMedications || "",
      });
      setP(r.data.profile);
      setMsg("تم تحديث بياناتك");
    } catch (e) {
      setMsg(e.response?.data?.message || "تعذر الحفظ");
    }
  };
  return (
    <>
      <PageTitle
        title="ملفي الصحي"
        description="راجع بياناتك الأساسية وأدخل معلوماتك الصحية ليطلع عليها طبيبك المعين."
      />
      <Notice message={msg} type="success" />
      <div className="panel">
        <form onSubmit={save} className="row g-3">
          <div className="col-md-6">
            <label className="form-label">الاسم</label>
            <input
              aria-label="الاسم"
              className="form-control"
              value={p.name || ""}
              onChange={(e) => setP({ ...p, name: e.target.value })}
            />
          </div>
          <div className="col-md-6">
            <label className="form-label">البريد الإلكتروني</label>
            <input
              aria-label="البريد الإلكتروني"
              className="form-control"
              value={p.email || ""}
              disabled
            />
          </div>
          <div className="col-md-4">
            <label className="form-label">الهاتف</label>
            <input
              aria-label="الهاتف"
              className="form-control"
              value={p.phone || ""}
              onChange={(e) => setP({ ...p, phone: e.target.value })}
            />
          </div>
          <div className="col-md-4">
            <label className="form-label">العمر</label>
            <input
              aria-label="العمر"
              className="form-control"
              type="number"
              value={p.age || ""}
              onChange={(e) => setP({ ...p, age: e.target.value })}
            />
          </div>
          <div className="col-md-4">
            <label className="form-label">النوع</label>
            <select
              aria-label="النوع"
              className="form-select"
              value={p.gender || ""}
              onChange={(e) => setP({ ...p, gender: e.target.value })}
            >
              <option value="">غير محدد</option>
              <option value="male">ذكر</option>
              <option value="female">أنثى</option>
              <option value="other">آخر</option>
            </select>
          </div>
          <div className="col-12">
            <hr />
            <b>المعلومات الصحية (اختياري — تظهر لطبيبك المعين فقط)</b>
          </div>
          <div className="col-md-4">
            <label className="form-label">فصيلة الدم</label>
            <select
              aria-label="فصيلة الدم"
              className="form-select"
              value={p.bloodType || ""}
              onChange={(e) => setP({ ...p, bloodType: e.target.value })}
            >
              <option value="">غير محددة</option>
              {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
          <div className="col-md-8">
            <label className="form-label">الأمراض المزمنة</label>
            <input
              aria-label="الأمراض المزمنة"
              className="form-control"
              value={p.chronicDiseases || ""}
              onChange={(e) => setP({ ...p, chronicDiseases: e.target.value })}
              placeholder="مثال: سكري، ضغط"
            />
          </div>
          <div className="col-md-6">
            <label className="form-label">الحساسية</label>
            <input
              aria-label="الحساسية"
              className="form-control"
              value={p.allergies || ""}
              onChange={(e) => setP({ ...p, allergies: e.target.value })}
              placeholder="مثال: البنسلين"
            />
          </div>
          <div className="col-md-6">
            <label className="form-label">الأدوية الحالية</label>
            <input
              aria-label="الأدوية الحالية"
              className="form-control"
              value={p.currentMedications || ""}
              onChange={(e) =>
                setP({ ...p, currentMedications: e.target.value })
              }
              placeholder="اكتب الأدوية التي تتناولها"
            />
          </div>
          <div className="col-12">
            <button className="btn btn-primary">حفظ التعديلات</button>
          </div>
        </form>
        <hr />
        <b>الطبيب المسؤول:</b> {p.doctorId?.name || "لم يتم تعيين طبيب لك بعد"}
      </div>
    </>
  );
}

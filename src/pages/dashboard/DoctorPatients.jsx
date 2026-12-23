import { useState, useEffect } from "react";
import api from "../../api";
import { PageTitle, Notice, Empty } from "../../components/UI";

export function DoctorPatients() {
  const [patients, setPatients] = useState([]),
    [active, setActive] = useState(null),
    [note, setNote] = useState(""),
    [date, setDate] = useState(""),
    [msg, setMsg] = useState(""),
    [err, setErr] = useState("");
  const load = () =>
    api.get("/doctor/patients").then((r) => setPatients(r.data.patients));
  useEffect(() => {
    load();
  }, []);
  const save = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      await api.post(`/doctor/patients/${active._id}/notes`, {
        note,
        followUpDate: date || null,
      });
      setMsg("تم حفظ ملاحظة المتابعة وإشعار المريض");
      setNote("");
      setDate("");
      setActive(null);
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر حفظ الملاحظة");
    }
  };
  return (
    <>
      <PageTitle
        title="مرضاي"
        description="المرضى الذين تم تعيينهم لك بواسطة الأدمن."
      />
      <Notice message={msg} type="success" />
      <Notice message={err} type="error" />
      <div className="panel">
        <div className="table-responsive">
          <table className="table align-middle">
            <thead>
              <tr>
                <th>اسم المريض</th>
                <th>البريد الإلكتروني</th>
                <th>الهاتف</th>
                <th>العمر</th>
                <th>حالة المتابعة</th>
                <th>عدد النتائج</th>
                <th>متابعة</th>
              </tr>
            </thead>
            <tbody>
              {patients.map((p) => (
                <tr key={p._id}>
                  <td>{p.name}</td>
                  <td>{p.email}</td>
                  <td>{p.phone || "—"}</td>
                  <td>{p.age || "—"}</td>
                  <td>
                    <span className="role-chip">
                      {p.hasCritical
                        ? "عاجلة — مراجعة"
                        : p.resultCount
                          ? "قيد المتابعة"
                          : "جديدة"}
                    </span>
                  </td>
                  <td>{p.resultCount || 0}</td>
                  <td>
                    <button
                      className="btn btn-outline-primary btn-sm"
                      onClick={() => setActive(p)}
                    >
                      إضافة ملاحظة
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!patients.length && <Empty text="لم يتم تعيين مرضى لك حتى الآن" />}
      </div>
      {active && (
        <div className="panel">
          <div className="d-flex justify-content-between align-items-center mb-3">
            <h5 className="mb-0">ملاحظة متابعة: {active.name}</h5>
            <button
              className="btn btn-light btn-sm"
              onClick={() => setActive(null)}
            >
              إغلاق
            </button>
          </div>
          <form onSubmit={save}>
            <label className="form-label">ملاحظة الطبيب</label>
            <textarea
              aria-label="ملاحظة الطبيب"
              className="form-control mb-3"
              rows="4"
              required
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="اكتب ملاحظة المتابعة..."
            />
            <label className="form-label">
              موعد المتابعة المقترح (اختياري)
            </label>
            <input
              aria-label="موعد المتابعة المقترح (اختياري)"
              className="form-control mb-3"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            <button className="btn btn-primary">حفظ الملاحظة</button>
          </form>
        </div>
      )}
    </>
  );
}

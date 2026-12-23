import { useEffect, useState } from "react";
import { MessageSquare, Send, AlertCircle } from "lucide-react";
import api from "../api";
import { PageTitle, Loading, Empty, Notice } from "../components/UI";

const fmt = (d) => (d ? new Date(d).toLocaleString("ar-EG") : "—");
const CATEGORIES = [
  ["service_quality", "جودة الخدمة"],
  ["lab_result", "نتيجة تحليل / معمل"],
  ["billing", "الفواتير والدفع"],
  ["other", "أخرى"],
];
const STATUS = {
  new: { label: "جديدة — بانتظار المراجعة", cls: "role-chip" },
  assigned: { label: "مُسندة لموظف", cls: "role-chip" },
  in_progress: { label: "قيد المعالجة", cls: "role-chip" },
  resolved: { label: "تم الحل بقرار", cls: "role-chip" },
  escalated: { label: "تظلم قيد المراجعة", cls: "role-chip" },
  closed: { label: "مغلقة", cls: "role-chip" },
};
const catLabel = (c) =>
  ({
    service_quality: "جودة الخدمة",
    lab_result: "نتيجة تحليل / معمل",
    billing: "الفواتير والدفع",
    other: "أخرى",
  })[c] || c;

export default function Support() {
  const [complaints, setComplaints] = useState([]);
  const [form, setForm] = useState({
    category: "service_quality",
    subject: "",
    message: "",
  });
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [loaded, setLoaded] = useState(false);
  const load = () =>
    api
      .get("/patients/complaints")
      .then((r) => setComplaints(r.data.complaints || []))
      .catch(() => setComplaints([]))
      .finally(() => setLoaded(true));
  useEffect(() => {
    load();
  }, []);
  const submit = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      const r = await api.post("/patients/complaints", form);
      setMsg(r.data.message);
      setForm({ category: "service_quality", subject: "", message: "" });
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر إرسال الشكوى");
    }
  };
  const escalate = async (c) => {
    if (!window.confirm("تسجيل تظلم على قرار هذه الشكوى لمراجعته مرة أخرى؟"))
      return;
    try {
      const r = await api.patch(`/patients/complaints/${c._id}/escalate`);
      setMsg(r.data.message);
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر تسجيل التظلم");
    }
  };
  return (
    <>
      <PageTitle
        title="الدعم والشكاوى"
        description="قدّم شكواك وتابع حالتها وقرار الحل — ولك حق التظلم على القرار."
      />
      <Notice message={err} type="error" />
      <Notice message={msg} type="success" />
      <div className="row g-4">
        <div className="col-lg-5">
          <div className="panel mb-0">
            <h5>تقديم شكوى</h5>
            <form onSubmit={submit}>
              <label className="form-label">تصنيف الشكوى</label>
              <select
                aria-label="تصنيف الشكوى"
                className="form-select mb-3"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              >
                {CATEGORIES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <label className="form-label">عنوان الشكوى</label>
              <input
                aria-label="عنوان الشكوى"
                className="form-control mb-3"
                required
                value={form.subject}
                onChange={(e) => setForm({ ...form, subject: e.target.value })}
                placeholder="ملخص قصير للمشكلة"
              />
              <label className="form-label">تفاصيل الشكوى</label>
              <textarea
                aria-label="تفاصيل الشكوى"
                className="form-control mb-3"
                rows="4"
                required
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
                placeholder="اشرح المشكلة بالتفصيل مع رقم الطلب إن وجد"
              />
              <button className="btn btn-primary">
                <Send size={16} /> إرسال الشكوى
              </button>
            </form>
          </div>
        </div>
        <div className="col-lg-7">
          <div className="panel mb-0">
            <h5>شكاواي ({complaints.length})</h5>
            {!loaded ? (
              <Loading />
            ) : complaints.length ? (
              complaints.map((c) => (
                <div className="note-item" key={c._id}>
                  <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
                    <b>
                      <MessageSquare size={15} /> {c.subject}
                    </b>
                    <span className="role-chip">
                      {STATUS[c.status]?.label || c.status}
                    </span>
                  </div>
                  <small className="text-muted d-block mb-1">
                    {catLabel(c.category)} · {fmt(c.createdAt)}
                  </small>
                  <p className="mb-1">{c.message}</p>
                  {c.resolution && (
                    <div className="notice notice-info mt-2">
                      <b>قرار الحل:</b> {c.resolution}
                      {c.resolvedAt ? ` (${fmt(c.resolvedAt)})` : ""}
                    </div>
                  )}
                  {["resolved", "closed"].includes(c.status) &&
                    c.status !== "escalated" && (
                      <button
                        className="btn btn-sm btn-outline-secondary mt-2"
                        onClick={() => escalate(c)}
                      >
                        <AlertCircle size={14} /> التظلم على القرار
                      </button>
                    )}
                </div>
              ))
            ) : (
              <Empty text="لا توجد شكاوى مسجلة" />
            )}
          </div>
        </div>
      </div>
    </>
  );
}

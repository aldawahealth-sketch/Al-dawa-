import { useState, useEffect } from "react";
import api from "../../api";
import { PageTitle, Notice } from "../../components/UI";
import { UploadCloud } from "lucide-react";

export function LabUpload() {
  const [patients, setPatients] = useState([]),
    [patientFilter, setPatientFilter] = useState(""),
    [attendedOrders, setAttendedOrders] = useState([]),
    [form, setForm] = useState({
      patientId: "",
      testName: "",
      notes: "",
      critical: "false",
      testValues: "[]",
      orderId: "",
    }),
    [file, setFile] = useState(null),
    [msg, setMsg] = useState(""),
    [err, setErr] = useState("");
  useEffect(() => {
    api
      .get("/lab/patients")
      .then((r) => setPatients(r.data.patients))
      .catch(() => setErr("تعذر تحميل قائمة المرضى"));
  }, []);
  // عند اختيار مريض: جلب طلبات الحجز التي سُجل حضورها لربط النتيجة بها (اختياري)
  useEffect(() => {
    setForm((f) => ({ ...f, orderId: "" }));
    setAttendedOrders([]);
    if (form.patientId)
      api
        .get(`/lab/orders?patientId=${form.patientId}&status=attended`)
        .then((r) => setAttendedOrders(r.data.orders || []))
        .catch(() => {});
  }, [form.patientId]);
  const filteredPatients = patients.filter((p) =>
    `${p.name} ${p.email}`.includes(patientFilter.trim()),
  );
  const selectedOrder = attendedOrders.find((o) => o._id === form.orderId);
  const submit = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    if (!file) return setErr("اختر ملف التقرير");
    const fd = new FormData();
    Object.entries(form).forEach(([k, v]) => fd.append(k, v));
    fd.append("report", file);
    try {
      JSON.parse(form.testValues || "[]");
    } catch {
      return setErr("صيغة قيم التحاليل غير صحيحة؛ راجع JSON");
    }
    try {
      const r = await api.post("/lab/results", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setMsg(r.data.message);
      setForm({
        patientId: "",
        testName: "",
        notes: "",
        critical: "false",
        testValues: "[]",
        orderId: "",
      });
      setFile(null);
      setAttendedOrders([]);
      e.target.reset();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر رفع النتيجة");
    }
  };
  return (
    <>
      <PageTitle
        title="رفع نتيجة تحليل"
        description="ارفع تقرير المريض ليصبح متاحاً له بانتظار المراجعة الطبية من الطبيب المسؤول."
      />
      <Notice message={msg} type="success" />
      <Notice message={err} type="error" />
      <div className="panel upload-panel">
        <form onSubmit={submit}>
          <label className="form-label">المريض</label>
          <input
            aria-label="المريض"
            className="form-control mb-2"
            placeholder="ابحث عن المريض بالاسم أو البريد"
            value={patientFilter}
            onChange={(e) => setPatientFilter(e.target.value)}
          />
          <select
            aria-label="المريض"
            className="form-select mb-3"
            required
            value={form.patientId}
            onChange={(e) => setForm({ ...form, patientId: e.target.value })}
          >
            <option value="">اختر المريض</option>
            {filteredPatients.map((p) => (
              <option key={p._id} value={p._id}>
                {p.name} — {p.email}
              </option>
            ))}
          </select>
          {!!attendedOrders.length && (
            <>
              <label className="form-label">
                ربط بطلب حجز (اختياري — لطلبات سُجل حضورها)
              </label>
              <select
                aria-label="ربط بطلب حجز (اختياري — لطلبات سُجل حضورها)"
                className="form-select mb-3"
                value={form.orderId}
                onChange={(e) => setForm({ ...form, orderId: e.target.value })}
              >
                <option value="">بدون ربط بطلب حجز</option>
                {attendedOrders.map((o) => (
                  <option key={o._id} value={o._id}>
                    {o.planSnapshot?.name} — {o.beneficiaryName}
                  </option>
                ))}
              </select>
            </>
          )}
          {selectedOrder && (
            <div className="notice notice-info mb-3">
              <b>التحقق من بيانات المستفيد قبل الفحص:</b>{" "}
              {selectedOrder.beneficiaryId?.name ||
                selectedOrder.beneficiaryName}
              {selectedOrder.beneficiaryId?.relationLabel
                ? ` (${selectedOrder.beneficiaryId.relationLabel})`
                : ""}
              {selectedOrder.beneficiaryAge
                ? ` — ${selectedOrder.beneficiaryAge} عام`
                : ""}{" "}
              · الباقة: {selectedOrder.planSnapshot?.name}. تأكد من هوية
              المستفيد قبل تنفيذ الفحص ورفع النتيجة.
            </div>
          )}
          <label className="form-label">اسم التحليل</label>
          <input
            aria-label="اسم التحليل"
            className="form-control mb-3"
            required
            value={form.testName}
            onChange={(e) => setForm({ ...form, testName: e.target.value })}
            placeholder="مثال: صورة دم كاملة"
          />
          <label className="form-label">تصنيف النتيجة</label>
          <select
            aria-label="تصنيف النتيجة"
            className="form-select mb-3"
            value={form.critical}
            onChange={(e) => setForm({ ...form, critical: e.target.value })}
          >
            <option value="false">نتيجة عادية</option>
            <option value="true">نتيجة حرجة — تتطلب تنبيهًا عاجلًا</option>
          </select>
          <label className="form-label">ملاحظات (اختياري)</label>
          <textarea
            aria-label="ملاحظات (اختياري)"
            className="form-control mb-3"
            rows="3"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
          <label className="form-label">قيم التحاليل (اختياري — JSON)</label>
          <textarea
            aria-label="قيم التحاليل (اختياري — JSON)"
            className="form-control mb-2"
            rows="5"
            value={form.testValues}
            onChange={(e) => setForm({ ...form, testValues: e.target.value })}
          />
          <small className="text-muted d-block mb-3">
            مثال JSON:
            [&#123;&quot;name&quot;:&quot;Hemoglobin&quot;,&quot;value&quot;:13.5,&quot;unit&quot;:&quot;g/dL&quot;,&quot;referenceMin&quot;:12,&quot;referenceMax&quot;:16,&quot;flag&quot;:&quot;normal&quot;,&quot;explanation&quot;:&quot;ضمن
            المدى المرجعي المدخل&quot;&#125;] — أدخل القيم كما هي في التقرير
            وتأكد من الوحدات والمدى المرجعي.
          </small>
          <label className="form-label">ملف التقرير (PDF فقط — حتى 8MB)</label>
          <input
            aria-label="ملف التقرير (PDF فقط — حتى 8MB)"
            className="form-control mb-4"
            type="file"
            accept=".pdf,application/pdf"
            required
            onChange={(e) => setFile(e.target.files[0])}
          />
          <button className="btn btn-primary">
            <UploadCloud size={18} /> رفع النتيجة وإتاحتها بانتظار المراجعة
            الطبية
          </button>
        </form>
      </div>
    </>
  );
}

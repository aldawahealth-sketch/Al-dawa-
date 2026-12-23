import { useEffect, useState } from "react";
import {
  Users,
  UserPlus,
  FileHeart,
  HeartPulse,
  CalendarCheck,
  ClipboardList,
  Activity,
  Pencil,
  Trash2,
  Baby,
} from "lucide-react";
import api from "../api";
import { PageTitle, Loading, Empty, Notice } from "../components/UI";
import {
  TestValuesTable,
  TestValuesTimeline,
} from "../components/TestValuesPanel";

const fmt = (d) => (d ? new Date(d).toLocaleString("ar-EG") : "—");
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("ar-EG") : "—");
const RELATIONS = [
  ["father", "الأب"],
  ["mother", "الأم"],
  ["son", "ابن"],
  ["daughter", "ابنة"],
  ["husband", "الزوج"],
  ["wife", "الزوجة"],
  ["other", "أخرى"],
];
const relationLabel = (r) =>
  ({
    father: "الأب",
    mother: "الأم",
    son: "ابن",
    daughter: "ابنة",
    husband: "الزوج",
    wife: "الزوجة",
    other: "أخرى",
  })[r] || r;
const orderLabels = {
  pending: "بانتظار التأكيد",
  confirmed: "مؤكد",
  attended: "تم الحضور",
  results_uploaded: "بانتظار مراجعة الطبيب",
  completed: "مكتمل",
  reschedule_requested: "طلب إعادة جدولة",
  rescheduled: "أُعيدت الجدولة",
  no_show: "لم يحضر",
  rejected: "مرفوض",
  cancelled: "ملغى",
};
const reviewLabels = {
  pending_review: "بانتظار المراجعة الطبية",
  under_review: "قيد المراجعة الطبية",
  review_completed: "اكتملت المراجعة (مسودة)",
  sent_to_patient: "أُرسلت للعميل",
  followup_required: "متابعة مطلوبة",
  reopened_for_correction: "أُعيد فتحها للتصحيح",
};

function Panel({ title, children, extra }) {
  return (
    <section className="panel mb-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h5 className="mb-0">{title}</h5>
        {extra}
      </div>
      {children}
    </section>
  );
}

export default function Beneficiaries() {
  const [beneficiaries, setBeneficiaries] = useState([]);
  const [editing, setEditing] = useState(null); // null | "new" | beneficiary
  const [form, setForm] = useState({
    name: "",
    relation: "father",
    age: "",
    gender: "",
    bloodType: "",
    chronicDiseases: "",
    allergies: "",
    currentMedications: "",
    familyHistory: "",
  });
  const [recordFor, setRecordFor] = useState(null); // beneficiary object
  const [record, setRecord] = useState(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [loaded, setLoaded] = useState(false);

  const load = () =>
    api
      .get("/patients/beneficiaries")
      .then((r) => {
        setBeneficiaries(r.data.beneficiaries || []);
      })
      .catch((e) =>
        setErr(e.response?.data?.message || "تعذر تحميل المستفيدين"),
      )
      .finally(() => setLoaded(true));
  useEffect(() => {
    load();
  }, []);

  const startNew = () => {
    setEditing("new");
    setForm({
      name: "",
      relation: "father",
      age: "",
      gender: "",
      bloodType: "",
      chronicDiseases: "",
      allergies: "",
      currentMedications: "",
      familyHistory: "",
    });
  };
  const startEdit = (b) => {
    setEditing(b);
    setForm({
      name: b.name,
      relation: b.relation,
      age: b.age ?? "",
      gender: b.gender || "",
      bloodType: b.bloodType || "",
      chronicDiseases: b.chronicDiseases || "",
      allergies: b.allergies || "",
      currentMedications: b.currentMedications || "",
      familyHistory: b.familyHistory || "",
    });
  };
  const save = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      const payload = {
        ...form,
        age: form.age === "" ? null : Number(form.age),
      };
      const r =
        editing === "new"
          ? await api.post("/patients/beneficiaries", payload)
          : await api.patch(`/patients/beneficiaries/${editing._id}`, payload);
      setMsg(r.data.message || "تم الحفظ");
      setEditing(null);
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر الحفظ");
    }
  };
  const remove = async (b) => {
    if (
      !window.confirm(
        `إزالة المستفيد ${b.name}؟ إذا كانت له طلبات سابقة سيتم إيقاف ملفه مع الحفاظ على سجله ونتائجه.`,
      )
    )
      return;
    try {
      const r = await api.delete(`/patients/beneficiaries/${b._id}`);
      setMsg(r.data.message);
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر التنفيذ");
    }
  };
  const openRecord = async (b) => {
    setRecordFor(b);
    setRecord(null);
    try {
      const r = await api.get(`/patients/beneficiaries/${b._id}/health-record`);
      setRecord(r.data);
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر تحميل السجل الصحي");
    }
  };

  return (
    <>
      <PageTitle
        title="المستفيدون وملفات الأسرة"
        description="أضف أفراد أسرتك كمستفيدين مستقلين — لكل مستفيد ملف صحي وسجل نتائج ومراجعات منفصل تمامًا."
      />
      <Notice message={err} type="error" />
      <Notice message={msg} type="success" />
      <Panel
        title={`المستفيدون (${beneficiaries.length})`}
        extra={
          <button className="btn btn-sm btn-primary" onClick={startNew}>
            <UserPlus size={15} /> إضافة مستفيد
          </button>
        }
      >
        {!loaded ? (
          <Loading />
        ) : beneficiaries.length ? (
          <div className="row g-3">
            {beneficiaries.map((b) => (
              <div className="col-md-6 col-lg-4" key={b._id}>
                <div className="panel h-100 mb-0">
                  <div className="d-flex justify-content-between align-items-start mb-2">
                    <div>
                      <b>
                        <Users size={16} /> {b.name}
                      </b>
                      <div>
                        <span className="role-chip">
                          {b._id === "self"
                            ? "صاحب الحساب"
                            : relationLabel(b.relation)}
                        </span>
                        {b.isMinor && (
                          <span className="role-chip ms-1">
                            <Baby size={12} /> قاصر
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="d-flex gap-1">
                      {b._id !== "self" && (
                        <button
                          className="btn btn-sm btn-outline-primary"
                          onClick={() => startEdit(b)}
                          title="تعديل"
                        >
                          <Pencil size={14} />
                        </button>
                      )}
                      {b._id !== "self" && (
                        <button
                          className="btn btn-sm btn-outline-danger"
                          onClick={() => remove(b)}
                          title="إزالة"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="small text-muted">
                    {b.age != null ? `${b.age} عام` : "العمر غير محدد"}{" "}
                    {b.gender === "male"
                      ? "· ذكر"
                      : b.gender === "female"
                        ? "· أنثى"
                        : ""}
                    <br />
                    {b.bloodType
                      ? `فصيلة الدم: ${b.bloodType}`
                      : "فصيلة الدم غير محددة"}
                    <br />
                    {b.chronicDiseases
                      ? `أمراض مزمنة: ${b.chronicDiseases}`
                      : "لا أمراض مزمنة مسجلة"}
                    <br />
                    {b.allergies ? `حساسية: ${b.allergies}` : ""}
                  </div>
                  <button
                    className="btn btn-outline-primary btn-sm mt-3 w-100"
                    onClick={() => openRecord(b)}
                  >
                    <FileHeart size={15} /> فتح السجل الصحي
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Empty text="أضف أفراد أسرتك لتحجز لهم وتتابع ملفاتهم الصحية بشكل منفصل" />
        )}
      </Panel>

      {editing && (
        <Panel
          title={
            editing === "new" ? "إضافة مستفيد جديد" : `تعديل: ${editing.name}`
          }
          extra={
            <button
              className="btn btn-sm btn-light"
              onClick={() => setEditing(null)}
            >
              إغلاق
            </button>
          }
        >
          <form onSubmit={save} className="row g-3">
            <div className="col-md-6">
              <label className="form-label">اسم المستفيد</label>
              <input
                aria-label="اسم المستفيد"
                className="form-control"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="col-md-3">
              <label className="form-label">صلة القرابة</label>
              <select
                aria-label="صلة القرابة"
                className="form-select"
                required
                value={form.relation}
                onChange={(e) => setForm({ ...form, relation: e.target.value })}
              >
                {RELATIONS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-md-3">
              <label className="form-label">العمر</label>
              <input
                aria-label="العمر"
                className="form-control"
                type="number"
                min="0"
                max="120"
                value={form.age}
                onChange={(e) => setForm({ ...form, age: e.target.value })}
              />
            </div>
            <div className="col-md-3">
              <label className="form-label">النوع</label>
              <select
                aria-label="النوع"
                className="form-select"
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value })}
              >
                <option value="">غير محدد</option>
                <option value="male">ذكر</option>
                <option value="female">أنثى</option>
                <option value="other">آخر</option>
              </select>
            </div>
            <div className="col-md-3">
              <label className="form-label">فصيلة الدم</label>
              <select
                aria-label="فصيلة الدم"
                className="form-select"
                value={form.bloodType}
                onChange={(e) =>
                  setForm({ ...form, bloodType: e.target.value })
                }
              >
                <option value="">غير محددة</option>
                {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-md-6">
              <label className="form-label">الأمراض المزمنة</label>
              <input
                aria-label="الأمراض المزمنة"
                className="form-control"
                value={form.chronicDiseases}
                onChange={(e) =>
                  setForm({ ...form, chronicDiseases: e.target.value })
                }
                placeholder="مثال: سكري، ضغط"
              />
            </div>
            <div className="col-md-6">
              <label className="form-label">الحساسية</label>
              <input
                aria-label="الحساسية"
                className="form-control"
                value={form.allergies}
                onChange={(e) =>
                  setForm({ ...form, allergies: e.target.value })
                }
                placeholder="مثال: البنسلين"
              />
            </div>
            <div className="col-md-6">
              <label className="form-label">الأدوية الحالية</label>
              <input
                aria-label="الأدوية الحالية"
                className="form-control"
                value={form.currentMedications}
                onChange={(e) =>
                  setForm({ ...form, currentMedications: e.target.value })
                }
              />
            </div>
            <div className="col-md-6">
              <label className="form-label">التاريخ العائلي</label>
              <input
                aria-label="التاريخ العائلي"
                className="form-control"
                value={form.familyHistory}
                onChange={(e) =>
                  setForm({ ...form, familyHistory: e.target.value })
                }
                placeholder="أمراض وراثية بالأسرة إن وجدت"
              />
            </div>
            <div className="col-12">
              <button className="btn btn-primary">
                {editing === "new"
                  ? "إضافة المستفيد وإنشاء ملفه الصحي"
                  : "حفظ التعديلات"}
              </button>
            </div>
          </form>
        </Panel>
      )}

      {recordFor && (
        <Panel
          title={`السجل الصحي: ${recordFor.name}`}
          extra={
            <button
              className="btn btn-sm btn-light"
              onClick={() => {
                setRecordFor(null);
                setRecord(null);
              }}
            >
              إغلاق
            </button>
          }
        >
          {!record ? (
            <Loading />
          ) : (
            <>
              <div className="row g-3 mb-4">
                <div className="col-md-2 col-6">
                  <div className="stat-card h-100">
                    <span>
                      <ClipboardList />
                    </span>
                    <div>
                      <small>طلبات الفحص</small>
                      <h3>{record.stats.orders}</h3>
                    </div>
                  </div>
                </div>
                <div className="col-md-2 col-6">
                  <div className="stat-card h-100">
                    <span>
                      <Activity />
                    </span>
                    <div>
                      <small>نتائج التحاليل</small>
                      <h3>{record.stats.results}</h3>
                    </div>
                  </div>
                </div>
                <div className="col-md-2 col-6">
                  <div className="stat-card h-100">
                    <span>
                      <HeartPulse />
                    </span>
                    <div>
                      <small>مراجعات طبية معتمدة</small>
                      <h3>{record.stats.reviews}</h3>
                    </div>
                  </div>
                </div>
                <div className="col-md-3 col-6">
                  <div className="stat-card h-100">
                    <span>
                      <CalendarCheck />
                    </span>
                    <div>
                      <small>مواعيد قادمة</small>
                      <h3>{record.stats.upcomingAppointments}</h3>
                    </div>
                  </div>
                </div>
                <div className="col-md-3 col-6">
                  <div className="stat-card h-100">
                    <span>
                      <CalendarCheck />
                    </span>
                    <div>
                      <small>مواعيد سابقة</small>
                      <h3>{record.stats.pastAppointments}</h3>
                    </div>
                  </div>
                </div>
              </div>
              <h6 className="mb-2">البيانات الأساسية والملف الصحي</h6>
              <div className="table-responsive mb-4">
                <table className="table table-sm">
                  <tbody>
                    <tr>
                      <th>العمر / النوع</th>
                      <td>
                        {record.beneficiary.age ?? "—"} /{" "}
                        {record.beneficiary.gender === "male"
                          ? "ذكر"
                          : record.beneficiary.gender === "female"
                            ? "أنثى"
                            : "—"}
                      </td>
                      <th>فصيلة الدم</th>
                      <td>{record.beneficiary.bloodType || "—"}</td>
                    </tr>
                    <tr>
                      <th>الأمراض المزمنة</th>
                      <td>{record.beneficiary.chronicDiseases || "—"}</td>
                      <th>الحساسية</th>
                      <td>{record.beneficiary.allergies || "—"}</td>
                    </tr>
                    <tr>
                      <th>الأدوية الحالية</th>
                      <td>{record.beneficiary.currentMedications || "—"}</td>
                      <th>التاريخ العائلي</th>
                      <td>{record.beneficiary.familyHistory || "—"}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <h6 className="mb-2">طلبات الفحوصات</h6>
              {record.orders.length ? (
                <div className="table-responsive mb-4">
                  <table className="table table-sm align-middle">
                    <thead>
                      <tr>
                        <th>الباقة</th>
                        <th>الموعد</th>
                        <th>المعمل</th>
                        <th>الحالة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {record.orders.map((o) => (
                        <tr key={o._id}>
                          <td>{o.planSnapshot?.name}</td>
                          <td>
                            {fmtDate(o.slotId?.date)} {o.slotId?.time}
                          </td>
                          <td>{o.laboratoryId?.name || "—"}</td>
                          <td>
                            <span className="role-chip">
                              {orderLabels[o.status] || o.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-muted small mb-4">
                  لا توجد طلبات فحص لهذا المستفيد بعد.
                </p>
              )}
              <h6 className="mb-2">النتائج والمراجعات الطبية</h6>
              {record.results.length ? (
                record.results.map((r) => (
                  <div className="note-item" key={r._id}>
                    <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
                      <b>{r.testName}</b>
                      <div className="d-flex gap-1 flex-wrap">
                        <span className="role-chip">
                          {r.critical ? "حرجة حسب المعمل" : "عادية"}
                        </span>
                        <span className="role-chip">
                          {reviewLabels[r.reviewStatus] || r.reviewStatus}
                        </span>
                      </div>
                    </div>
                    <small className="text-muted">
                      {r.laboratoryId?.name} · {fmt(r.createdAt)}
                    </small>
                    <TestValuesTable values={r.testValues || []} />
                  </div>
                ))
              ) : (
                <p className="text-muted small mb-4">
                  لا توجد نتائج لهذا المستفيد بعد.
                </p>
              )}
              {!!record.reviews.length && (
                <>
                  <h6 className="mt-3 mb-2">المراجعات الطبية المعتمدة</h6>
                  {record.reviews.map((v) => (
                    <div className="note-item" key={v._id}>
                      <b>
                        مراجعة إصدار {v.version} — {fmt(v.sentAt)}
                      </b>
                      <p className="mb-1">{v.note}</p>
                      {v.recommendations && (
                        <p className="mb-1">
                          <b>التوصيات:</b> {v.recommendations}
                        </p>
                      )}
                      {v.followUpPlan && (
                        <p className="mb-1">
                          <b>خطة المتابعة:</b> {v.followUpPlan}
                        </p>
                      )}
                      {v.followUpDate && (
                        <small>موعد المتابعة: {fmtDate(v.followUpDate)}</small>
                      )}
                    </div>
                  ))}
                </>
              )}
              <h6 className="mt-3 mb-2">
                تغير القيم عبر الزمن (لنفس الفحص والوحدة)
              </h6>
              <TestValuesTimeline results={record.results || []} />
              <h6 className="mt-3 mb-2">التسلسل الزمني</h6>
              {record.timeline.map((t, i) => (
                <div className="note-item" key={i}>
                  <b>{t.title}</b>
                  <small className="d-block text-muted">
                    {fmt(t.at)} · {t.detail}
                  </small>
                </div>
              ))}
              <div className="dashboard-tip">
                <b>خصوصية السجل</b>
                <p>
                  هذا السجل مخصص للمستفيد المحدد فقط ولا تظهر نتائجه في ملف أي
                  شخص آخر. يطلع عليه الطبيب المسؤول عن متابعة الحساب.
                </p>
              </div>
            </>
          )}
        </Panel>
      )}
    </>
  );
}

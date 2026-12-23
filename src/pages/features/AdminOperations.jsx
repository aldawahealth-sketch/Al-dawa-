import { useState, useEffect } from "react";
import api from "../../api";
import {
  FlaskConical,
  Stethoscope,
  CalendarCheck,
  Package,
  ReceiptText,
  MessageSquare,
  TrendingUp,
  ClipboardList,
  FileText,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Settings,
  Users,
  Ban,
  RotateCcw,
} from "lucide-react";
import { PageTitle, Notice, Empty } from "../../components/UI";
import { Stat, Panel, correctionLabels, fmt, fmtDate } from "./shared";
import { AdminWallets } from ".././Wallet";

const orderLabels = {
  pending: "بانتظار التأكيد",
  confirmed: "مؤكد",
  attended: "تم الحضور",
  results_uploaded: "بانتظار مراجعة الطبيب",
  completed: "مكتمل",
  rejected: "مرفوض",
  cancelled: "ملغى",
  reschedule_requested: "طلب إعادة جدولة",
  rescheduled: "أُعيدت جدولته",
  no_show: "لم يحضر",
};

const complaintCat = {
  service_quality: "جودة الخدمة",
  lab_result: "نتيجة تحليل / معمل",
  billing: "الفواتير والدفع",
  other: "أخرى",
};

const complaintStatus = {
  new: "جديدة",
  assigned: "مُسندة",
  in_progress: "قيد المعالجة",
  resolved: "تم الحل",
  escalated: "تظلم",
  closed: "مغلقة",
};

/* ================= لوحة الإدارة: التبويبات الثمانية ================= */
export function AdminOperations() {
  const [tab, setTab] = useState("labs"),
    [data, setData] = useState(null),
    [users, setUsers] = useState([]),
    [search, setSearch] = useState(""),
    [role, setRole] = useState("patient"),
    [plans, setPlans] = useState([]),
    [messages, setMessages] = useState([]),
    [logs, setLogs] = useState([]),
    [corrections, setCorrections] = useState([]),
    [orders, setOrders] = useState([]),
    [orderStats, setOrderStats] = useState({}),
    [orderFilters, setOrderFilters] = useState({ status: "", search: "" }),
    [complaints, setComplaints] = useState([]),
    [reports, setReports] = useState(null),
    [fin, setFin] = useState(null),
    [settings, setSettings] = useState(null),
    [page, setPage] = useState(1),
    [pagination, setPagination] = useState({ pages: 1, total: 0 }),
    [form, setForm] = useState({
      name: "",
      description: "",
      price: 0,
      durationDays: 30,
      features: "",
      analyses: "",
      labCost: 0,
      doctorFee: 0,
    }),
    [editPlan, setEditPlan] = useState(null),
    [interveneFor, setInterveneFor] = useState(null),
    [intervene, setIntervene] = useState({
      action: "",
      reason: "",
      laboratoryId: "",
      doctorId: "",
      newSlotId: "",
    }),
    [err, setErr] = useState(""),
    [msg, setMsg] = useState("");
  const load = async () => {
    setErr("");
    try {
      if (tab === "labs") {
        const [a, b, c] = await Promise.all([
          api.get("/admin/overview"),
          api.get(
            `/admin/users?role=${role}&search=${encodeURIComponent(search)}&page=${page}&limit=10`,
          ),
          api.get("/admin/corrections"),
        ]);
        setData(a.data);
        setUsers(b.data.users || []);
        setPagination(b.data.pagination || { pages: 1, total: 0 });
        setCorrections(c.data.results || []);
      }
      if (tab === "doctors") {
        const [b, r] = await Promise.all([
          api.get(
            `/admin/users?role=doctor&search=${encodeURIComponent(search)}&page=${page}&limit=10`,
          ),
          api.get("/admin/reports"),
        ]);
        setUsers(b.data.users || []);
        setPagination(b.data.pagination || { pages: 1, total: 0 });
        setReports(r.data);
      }
      if (tab === "plans") {
        const r = await api.get("/admin/plans");
        setPlans(r.data.plans || []);
      }
      if (tab === "messages") {
        const r = await api.get("/admin/messages");
        setMessages(r.data.messages || []);
      }
      if (tab === "audit") {
        const r = await api.get("/admin/audit?page=1&limit=50");
        setLogs(r.data.logs || []);
      }
      if (tab === "orders") {
        const q = new URLSearchParams();
        if (orderFilters.status) q.set("status", orderFilters.status);
        if (orderFilters.search) q.set("search", orderFilters.search);
        q.set("limit", "50");
        const r = await api.get(`/admin/orders?${q.toString()}`);
        setOrders(r.data.orders || []);
        setOrderStats(r.data.stats || {});
      }
      if (tab === "complaints") {
        const r = await api.get("/admin/complaints");
        setComplaints(r.data.complaints || []);
      }
      if (tab === "reports") {
        const r = await api.get("/admin/reports");
        setReports(r.data);
      }
      if (tab === "financial") {
        const [s, f] = await Promise.all([
          api.get("/admin/financial/settings"),
          api.get("/admin/financial/report"),
        ]);
        setSettings(s.data.settings);
        setFin(f.data);
      }
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر تحميل بيانات الإدارة");
    }
  };
  useEffect(() => {
    load();
  }, [tab, role, search, page, orderFilters.status]);
  const [intLabs, setIntLabs] = useState([]),
    [intSlots, setIntSlots] = useState([]);
  useEffect(() => {
    if (interveneFor) {
      api
        .get("/admin/users?role=doctor&limit=50")
        .then((r) => setUsers(r.data.users || []))
        .catch(() => {});
      api
        .get("/admin/labs")
        .then((r) => setIntLabs(r.data.labs || []))
        .catch(() => {});
    }
  }, [interveneFor]);
  useEffect(() => {
    // مواعيد التدخل: لتحويل المعمل تُعرض مواعيد المعمل الجديد، ولتعديل الموعد مواعيد معمل الطلب الحالي
    const labId =
      intervene.action === "reschedule"
        ? interveneFor?.laboratoryId?._id || interveneFor?.laboratoryId
        : intervene.laboratoryId;
    if (labId)
      api
        .get(`/admin/labs/slots?laboratoryId=${labId}`)
        .then((r) => setIntSlots(r.data.slots || []))
        .catch(() => setIntSlots([]));
    else setIntSlots([]);
  }, [intervene.laboratoryId, intervene.action, interveneFor]);
  const tabs = [
    ["labs", "المعامل", FlaskConical],
    ["doctors", "الأطباء", Stethoscope],
    ["orders", "الطلبات والتدخل", CalendarCheck],
    ["plans", "الباقات", Package],
    ["wallets", "المحافظ والمالية", ReceiptText],
    ["complaints", "الشكاوى", MessageSquare],
    ["reports", "التقارير", TrendingUp],
    ["financial", "المالية التشغيلية", ReceiptText],
    ["audit", "التدقيق", ClipboardList],
    ["messages", "رسائل التواصل", MessageSquare],
  ];
  const savePlan = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        price: Number(form.price) || 0,
        durationDays: Number(form.durationDays) || 30,
        features: form.features
          .split("\n")
          .map((x) => x.trim())
          .filter(Boolean),
        analyses: form.analyses
          .split("\n")
          .map((x) => x.trim())
          .filter(Boolean),
      };
      if (editPlan) {
        await api.patch(`/admin/plans/${editPlan._id}`, payload);
        setMsg("تم تحديث الباقة");
        setEditPlan(null);
      } else {
        await api.post("/admin/plans", payload);
        setMsg("تم إنشاء الباقة");
      }
      setForm({
        name: "",
        description: "",
        price: 0,
        durationDays: 30,
        features: "",
        analyses: "",
        labCost: 0,
        doctorFee: 0,
      });
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر حفظ الباقة");
    }
  };
  const startEdit = (p) => {
    setEditPlan(p);
    setForm({
      name: p.name || "",
      description: p.description || "",
      price: p.price ?? 0,
      durationDays: p.durationDays ?? 30,
      features: (p.features || []).join("\n"),
      analyses: (p.analyses || []).join("\n"),
      labCost: p.labCost ?? 0,
      doctorFee: p.doctorFee ?? 0,
    });
  };
  const togglePlan = async (p) => {
    try {
      await api.patch(`/admin/plans/${p._id}`, { active: !p.active });
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر تحديث الباقة");
    }
  };
  const removePlan = async (p) => {
    if (
      !window.confirm(
        "حذف هذه الباقة؟ الباقات المرتبطة بطلبات حجز لا يمكن حذفها — استخدم الإيقاف.",
      )
    )
      return;
    try {
      await api.delete(`/admin/plans/${p._id}`);
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر حذف الباقة");
    }
  };
  const updateMessage = async (id, status, adminNote) => {
    try {
      await api.patch(`/admin/messages/${id}`, { status, adminNote });
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر تحديث الرسالة");
    }
  };
  const runIntervene = async (e) => {
    e.preventDefault();
    try {
      const r = await api.patch(
        `/admin/orders/${interveneFor._id}/intervene`,
        intervene,
      );
      setMsg(r.data.message);
      setInterveneFor(null);
      setIntervene({
        action: "",
        reason: "",
        laboratoryId: "",
        doctorId: "",
        newSlotId: "",
      });
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر تنفيذ التدخل");
    }
  };
  const updateComplaint = async (id, payload) => {
    try {
      await api.patch(`/admin/complaints/${id}`, payload);
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر تحديث الشكوى");
    }
  };
  const resolveComplaint = async (c) => {
    const resolution = window.prompt("قرار حل الشكوى (موثق):");
    if (!resolution?.trim()) return;
    updateComplaint(c._id, { status: "resolved", resolution });
  };
  const saveSettings = async (e) => {
    e.preventDefault();
    try {
      const r = await api.patch("/admin/financial/settings", {
        commissionRate: Number(settings.commissionRate),
      });
      setSettings(r.data.settings);
      setMsg("تم تحديث نسبة العمولة (تسري على الطلبات الجديدة فقط)");
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر الحفظ");
    }
  };
  const refundPayment = async (o) => {
    const note = window.prompt("سبب استرداد الدفعة:");
    if (note === null) return;
    try {
      await api.patch(`/admin/financial/payments/${o._id}/refund`, { note });
      setMsg("تم تسجيل الاسترداد");
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر الاسترداد");
    }
  };
  return (
    <>
      <PageTitle
        title="إدارة الشبكة"
        description="مؤشرات التشغيل وإدارة أقسام المنصة والتدخل الموثق."
      />
      <Notice message={err} type="error" />
      <Notice message={msg} type="success" />
      <div className="d-flex flex-wrap gap-2 mb-3">
        {tabs.map(([id, label, I]) => (
          <button
            key={id}
            onClick={() => {
              setTab(id);
              setMsg("");
            }}
            className={`btn ${tab === id ? "btn-primary" : "btn-outline-primary"} btn-sm`}
          >
            <I size={15} /> {label}
          </button>
        ))}
      </div>

      {tab === "labs" && (
        <>
          <div className="row g-3 mb-4">
            {data && (
              <>
                <Stat
                  label="إجمالي النتائج"
                  value={data.totalResults || 0}
                  icon={FileText}
                />
                <Stat
                  label="نتائج حرجة"
                  value={data.criticalResults || 0}
                  icon={AlertTriangle}
                />
                <Stat
                  label="نسبة فتح التقارير"
                  value={`${data.openedRate || 0}%`}
                  icon={CheckCircle2}
                />
                <Stat
                  label="المعامل"
                  value={data.laboratories || 0}
                  icon={FlaskConical}
                />
              </>
            )}
          </div>
          <Panel title="أداء المعامل">
            {(data?.labStats || []).map((x) => (
              <div
                className="d-flex justify-content-between border-bottom py-2"
                key={x._id}
              >
                <span>{x.name || "معمل"}</span>
                <b>{x.count} تقرير</b>
              </div>
            ))}
            <p className="text-muted mt-3">
              متوسط زمن معالجة رفع الملف: {data?.averageUploadDurationMs ?? "—"}{" "}
              مللي ثانية (وقت المعالجة داخل الخادم وليس انتظار المريض).
            </p>
          </Panel>
          <Panel title="طلبات التصحيح (كل المعامل)">
            {corrections.length ? (
              corrections.map((c) => (
                <div className="note-item" key={c._id}>
                  <div className="d-flex justify-content-between">
                    <b>
                      {c.patientId?.name} — {c.testName}
                    </b>
                    <span className="role-chip">
                      {correctionLabels[c.status] || c.status}
                    </span>
                  </div>
                  <p className="mb-1">سبب الطلب: {c.correctionNote || "—"}</p>
                  {c.correctionResponse && (
                    <p className="mb-1">رد المعمل: {c.correctionResponse}</p>
                  )}
                  <small>
                    {c.laboratoryId?.name || "معمل"} · {fmt(c.updatedAt)}
                  </small>
                </div>
              ))
            ) : (
              <Empty text="لا توجد طلبات تصحيح" />
            )}
          </Panel>
          <Panel title="الحسابات">
            <div className="row g-2 mb-3">
              <div className="col-md-8">
                <input
                  aria-label="بحث بالاسم أو البريد"
                  className="form-control"
                  placeholder="بحث بالاسم أو البريد"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
              <div className="col-md-4">
                <select
                  aria-label="نوع الحساب"
                  className="form-select"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                >
                  <option value="patient">المرضى</option>
                  <option value="doctor">الأطباء</option>
                  <option value="laboratory">المعامل</option>
                  <option value="admin">الإدارة</option>
                </select>
              </div>
            </div>
            <UserAdminTable users={users} />
            <div className="d-flex justify-content-between align-items-center mt-3">
              <button
                className="btn btn-outline-primary btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                السابق
              </button>
              <span>
                صفحة {page} من {pagination.pages || 1}
              </span>
              <button
                className="btn btn-outline-primary btn-sm"
                disabled={page >= (pagination.pages || 1)}
                onClick={() => setPage((p) => p + 1)}
              >
                التالي
              </button>
            </div>
          </Panel>
        </>
      )}

      {tab === "doctors" && (
        <>
          <Panel title="الأطباء">
            <input
              aria-label="بحث باسم الطبيب أو البريد"
              className="form-control mb-3"
              placeholder="بحث باسم الطبيب أو البريد"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <UserAdminTable users={users} />
            <div className="d-flex justify-content-between align-items-center mt-3">
              <button
                className="btn btn-outline-primary btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                السابق
              </button>
              <span>
                صفحة {page} من {pagination.pages || 1}
              </span>
              <button
                className="btn btn-outline-primary btn-sm"
                disabled={page >= (pagination.pages || 1)}
                onClick={() => setPage((p) => p + 1)}
              >
                التالي
              </button>
            </div>
          </Panel>
          {reports && (
            <Panel title="أداء الأطباء (عدد المراجعات المعتمدة ومتوسط زمنها)">
              <div className="table-responsive">
                <table className="table">
                  <thead>
                    <tr>
                      <th>الطبيب</th>
                      <th>التخصص</th>
                      <th>المراجعات</th>
                      <th>متوسط زمن المراجعة (ساعة)</th>
                      <th>الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(reports.doctors || []).map((d) => (
                      <tr key={d.id}>
                        <td>{d.name}</td>
                        <td>{d.specialty || "—"}</td>
                        <td>{d.reviews}</td>
                        <td>{d.avgReviewHours ?? "—"}</td>
                        <td>{d.active ? "نشط" : "موقوف"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!reports.doctors?.length && <Empty text="لا مراجعات بعد" />}
            </Panel>
          )}
        </>
      )}

      {tab === "orders" && (
        <>
          <div className="row g-3 mb-4">
            <Stat
              label="إجمالي الطلبات"
              value={orderStats.total || 0}
              icon={CalendarCheck}
            />
            <Stat
              label="بانتظار التأكيد"
              value={orderStats.pending || 0}
              icon={Clock}
            />
            <Stat
              label="سُجل حضورها"
              value={orderStats.attended || 0}
              icon={CheckCircle2}
            />
            <Stat
              label="مكتملة"
              value={orderStats.completed || 0}
              icon={FileText}
            />
          </div>
          <Panel title="كل الطلبات (بحث وتصفية وتدخل موثق)">
            <div className="row g-2 mb-3">
              <div className="col-md-6">
                <input
                  aria-label="بحث باسم العميل/المستفيد/رقم الفاتورة"
                  className="form-control"
                  placeholder="بحث باسم العميل/المستفيد/رقم الفاتورة"
                  value={orderFilters.search}
                  onChange={(e) =>
                    setOrderFilters((f) => ({ ...f, search: e.target.value }))
                  }
                  onBlur={() => load()}
                  onKeyDown={(e) => e.key === "Enter" && load()}
                />
              </div>
              <div className="col-md-6">
                <select
                  aria-label="حالة الطلب"
                  className="form-select"
                  value={orderFilters.status}
                  onChange={(e) =>
                    setOrderFilters((f) => ({ ...f, status: e.target.value }))
                  }
                >
                  <option value="">كل الحالات</option>
                  <option value="pending">بانتظار التأكيد</option>
                  <option value="confirmed">مؤكدة</option>
                  <option value="attended">تم الحضور</option>
                  <option value="completed">مكتملة</option>
                  <option value="cancelled">ملغاة</option>
                  <option value="rejected">مرفوضة</option>
                </select>
              </div>
            </div>
            <div className="table-responsive">
              <table className="table align-middle">
                <thead>
                  <tr>
                    <th>العميل</th>
                    <th>المستفيد</th>
                    <th>الموعد</th>
                    <th>الطبيب المسؤول</th>
                    <th>الدفع</th>
                    <th>الحالة</th>
                    <th>تدخل إداري</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o._id}>
                      <td>{o.patientId?.name}</td>
                      <td>{o.beneficiaryId?.name || o.beneficiaryName}</td>
                      <td>
                        {o.slotId
                          ? `${fmtDate(o.slotId.date)} ${o.slotId.time}`
                          : "—"}
                      </td>
                      <td>{o.doctorId?.name || "—"}</td>
                      <td>
                        <span className="role-chip">
                          {o.paymentStatus === "unpaid"
                            ? "غير مدفوع"
                            : o.paymentStatus === "paid_at_attendance"
                              ? "مدفوع"
                              : o.paymentStatus === "refunded"
                                ? "مسترد"
                                : o.paymentStatus}
                        </span>
                        {o.invoiceNo && (
                          <small className="d-block text-muted">
                            {o.invoiceNo}
                          </small>
                        )}
                      </td>
                      <td>
                        <span className="role-chip">
                          {orderLabels[o.status] || o.status}
                        </span>
                      </td>
                      <td>
                        <button
                          className="btn btn-sm btn-outline-primary"
                          onClick={() => setInterveneFor(o)}
                        >
                          <Settings size={13} /> تدخل
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!orders.length && <Empty text="لا توجد طلبات" />}
          </Panel>
          {interveneFor && (
            <Panel
              title={`تدخل إداري موثق: ${interveneFor.planSnapshot?.name || ""} — ${interveneFor.beneficiaryName}`}
              extra={
                <button
                  className="btn btn-sm btn-light"
                  onClick={() => setInterveneFor(null)}
                >
                  إغلاق
                </button>
              }
            >
              <form onSubmit={runIntervene} className="row g-3">
                <div className="col-md-4">
                  <label className="form-label">نوع التدخل</label>
                  <select
                    aria-label="نوع التدخل"
                    className="form-select"
                    required
                    value={intervene.action}
                    onChange={(e) =>
                      setIntervene((i) => ({ ...i, action: e.target.value }))
                    }
                  >
                    <option value="">اختر التدخل</option>
                    <option value="change_doctor">تغيير الطبيب المسؤول</option>
                    <option value="change_lab">تحويل الطلب لمعمل آخر</option>
                    <option value="reschedule">تعديل الموعد</option>
                    <option value="revert">إرجاع الطلب لمرحلة سابقة</option>
                    <option value="cancel">إلغاء الطلب</option>
                  </select>
                </div>
                {intervene.action === "change_doctor" && (
                  <div className="col-md-4">
                    <label className="form-label">الطبيب الجديد</label>
                    <select
                      aria-label="الطبيب الجديد"
                      className="form-select"
                      required
                      value={intervene.doctorId}
                      onChange={(e) =>
                        setIntervene((i) => ({
                          ...i,
                          doctorId: e.target.value,
                        }))
                      }
                    >
                      <option value="">اختر</option>
                      {users.map((u) => (
                        <option key={u._id} value={u._id}>
                          {u.name}
                          {u.specialty ? ` (${u.specialty})` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {intervene.action === "change_lab" && (
                  <>
                    <div className="col-md-4">
                      <label className="form-label">المعمل الجديد</label>
                      <select
                        aria-label="المعمل الجديد"
                        className="form-select"
                        required
                        value={intervene.laboratoryId}
                        onChange={(e) =>
                          setIntervene((i) => ({
                            ...i,
                            laboratoryId: e.target.value,
                            newSlotId: "",
                          }))
                        }
                      >
                        <option value="">اختر المعمل</option>
                        {intLabs
                          .filter(
                            (l) =>
                              l.active &&
                              l._id !==
                                (interveneFor.laboratoryId?._id ||
                                  interveneFor.laboratoryId),
                          )
                          .map((l) => (
                            <option key={l._id} value={l._id}>
                              {l.name}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div className="col-md-4">
                      <label className="form-label">
                        موعد متاح لدى المعمل الجديد
                      </label>
                      <select
                        aria-label="موعد متاح لدى المعمل الجديد"
                        className="form-select"
                        required
                        value={intervene.newSlotId}
                        onChange={(e) =>
                          setIntervene((i) => ({
                            ...i,
                            newSlotId: e.target.value,
                          }))
                        }
                        disabled={!intervene.laboratoryId}
                      >
                        <option value="">
                          {intervene.laboratoryId
                            ? "اختر الموعد"
                            : "اختر المعمل أولًا"}
                        </option>
                        {intSlots
                          .filter((s) => s.available)
                          .map((s) => (
                            <option key={s._id} value={s._id}>
                              {fmtDate(s.date)} — {s.time}
                            </option>
                          ))}
                      </select>
                    </div>
                  </>
                )}
                {intervene.action === "reschedule" && (
                  <div className="col-md-4">
                    <label className="form-label">
                      الموعد الجديد (لنفس المعمل)
                    </label>
                    <select
                      aria-label="الموعد الجديد (لنفس المعمل)"
                      className="form-select"
                      required
                      value={intervene.newSlotId}
                      onChange={(e) =>
                        setIntervene((i) => ({
                          ...i,
                          newSlotId: e.target.value,
                        }))
                      }
                    >
                      <option value="">اختر الموعد</option>
                      {intSlots
                        .filter((s) => s.available)
                        .map((s) => (
                          <option key={s._id} value={s._id}>
                            {fmtDate(s.date)} — {s.time}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
                <div className="col-md-8">
                  <label className="form-label">
                    سبب التدخل (إلزامي — يوثق في سجل الطلب والتدقيق)
                  </label>
                  <input
                    aria-label="سبب التدخل (إلزامي — يوثق في سجل الطلب والتدقيق)"
                    className="form-control"
                    required
                    value={intervene.reason}
                    onChange={(e) =>
                      setIntervene((i) => ({ ...i, reason: e.target.value }))
                    }
                  />
                </div>
                <div className="col-12">
                  <button className="btn btn-primary">
                    تنفيذ التدخل وتوثيقه
                  </button>
                </div>
              </form>
              <div className="notice notice-info mt-3">
                يُمنع أي تدخل إداري من تعديل أو تزوير المراجعات الطبية — التدخل
                يقتصر على الجوانب التشغيلية.
              </div>
            </Panel>
          )}
        </>
      )}

      {tab === "plans" && (
        <>
          <Panel
            title={editPlan ? `تعديل الباقة: ${editPlan.name}` : "إنشاء باقة"}
          >
            <form className="row g-2" onSubmit={savePlan}>
              <div className="col-md-6">
                <input
                  aria-label="اسم الباقة"
                  className="form-control"
                  placeholder="اسم الباقة"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="col-md-3">
                <input
                  aria-label="السعر للعميل"
                  className="form-control"
                  type="number"
                  min="0"
                  placeholder="السعر للعميل"
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: e.target.value })}
                />
              </div>
              <div className="col-md-3">
                <input
                  aria-label="المدة بالأيام"
                  className="form-control"
                  type="number"
                  min="1"
                  placeholder="المدة بالأيام"
                  value={form.durationDays}
                  onChange={(e) =>
                    setForm({ ...form, durationDays: e.target.value })
                  }
                />
              </div>
              <div className="col-md-3">
                <input
                  aria-label="تكلفة التحاليل"
                  className="form-control"
                  type="number"
                  min="0"
                  placeholder="تكلفة التحاليل"
                  value={form.labCost}
                  onChange={(e) =>
                    setForm({ ...form, labCost: e.target.value })
                  }
                />
              </div>
              <div className="col-md-3">
                <input
                  aria-label="أتعاب الطبيب"
                  className="form-control"
                  type="number"
                  min="0"
                  placeholder="أتعاب الطبيب"
                  value={form.doctorFee}
                  onChange={(e) =>
                    setForm({ ...form, doctorFee: e.target.value })
                  }
                />
              </div>
              <div className="col-12">
                <textarea
                  aria-label="وصف الباقة"
                  className="form-control"
                  placeholder="وصف الباقة"
                  value={form.description}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                />
              </div>
              <div className="col-md-6">
                <textarea
                  aria-label="التحاليل المتضمنة — كل سطر تحليل"
                  className="form-control"
                  placeholder="التحاليل المتضمنة — كل سطر تحليل"
                  value={form.analyses}
                  onChange={(e) =>
                    setForm({ ...form, analyses: e.target.value })
                  }
                />
              </div>
              <div className="col-md-6">
                <textarea
                  aria-label="مميزات الباقة — كل ميزة في سطر"
                  className="form-control"
                  placeholder="مميزات الباقة — كل ميزة في سطر"
                  value={form.features}
                  onChange={(e) =>
                    setForm({ ...form, features: e.target.value })
                  }
                />
              </div>
              <div className="col-12 d-flex gap-2">
                <button className="btn btn-primary">
                  {editPlan ? "حفظ التعديل" : "حفظ الباقة"}
                </button>
                {editPlan && (
                  <button
                    type="button"
                    className="btn btn-light"
                    onClick={() => {
                      setEditPlan(null);
                      setForm({
                        name: "",
                        description: "",
                        price: 0,
                        durationDays: 30,
                        features: "",
                        analyses: "",
                        labCost: 0,
                        doctorFee: 0,
                      });
                    }}
                  >
                    إلغاء التعديل
                  </button>
                )}
              </div>
            </form>
          </Panel>
          <Panel title="الباقات المسجلة">
            {plans.map((p) => (
              <div className="note-item" key={p._id}>
                <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
                  <b>
                    {p.name}{" "}
                    {!p.active && <span className="role-chip">موقوفة</span>}
                  </b>
                  <div className="d-flex gap-1 flex-wrap">
                    <button
                      className="btn btn-sm btn-outline-primary"
                      onClick={() => startEdit(p)}
                    >
                      تعديل
                    </button>
                    <button
                      className="btn btn-sm btn-outline-secondary"
                      onClick={() => togglePlan(p)}
                    >
                      {p.active ? "إيقاف" : "تفعيل"}
                    </button>
                    <button
                      className="btn btn-sm btn-outline-danger"
                      onClick={() => removePlan(p)}
                    >
                      حذف
                    </button>
                  </div>
                </div>{" "}
                — {p.price} جنيه / {p.durationDays} يوم{" "}
                {p.labCost ? `· تكلفة ${p.labCost}` : ""}{" "}
                {p.doctorFee ? `· أتعاب طبيب ${p.doctorFee}` : ""}
                <p>{p.description}</p>
                {!!(p.analyses || []).length && (
                  <ul className="small text-muted ps-3">
                    {p.analyses.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                )}
                <ul>
                  {(p.features || []).map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ul>
              </div>
            ))}
            {!plans.length && <Empty text="لا توجد باقات بعد" />}
          </Panel>
        </>
      )}

      {tab === "complaints" && (
        <Panel title={`الشكاوى (${complaints.length})`}>
          {complaints.length ? (
            complaints.map((c) => (
              <div className="note-item" key={c._id}>
                <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
                  <b>
                    {c.subject} — {c.name || c.patientId?.name}
                  </b>
                  <span className="role-chip">
                    {complaintStatus[c.status] || c.status}
                  </span>
                </div>
                <small className="text-muted d-block">
                  {complaintCat[c.category]} · {fmt(c.createdAt)}
                </small>
                <p className="mt-2 mb-1">{c.message}</p>
                {c.resolution && (
                  <div className="notice notice-info">
                    <b>القرار الموثق:</b> {c.resolution}
                  </div>
                )}
                <div className="d-flex gap-2 mt-2 flex-wrap">
                  {c.status === "new" && (
                    <button
                      className="btn btn-sm btn-outline-primary"
                      onClick={() =>
                        updateComplaint(c._id, { status: "in_progress" })
                      }
                    >
                      بدء المعالجة
                    </button>
                  )}
                  {["new", "assigned", "in_progress"].includes(c.status) && (
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => resolveComplaint(c)}
                    >
                      توثيق قرار الحل
                    </button>
                  )}
                  {c.status === "resolved" && (
                    <button
                      className="btn btn-sm btn-outline-secondary"
                      onClick={() =>
                        updateComplaint(c._id, { status: "closed" })
                      }
                    >
                      إغلاق
                    </button>
                  )}
                  {c.status === "escalated" && (
                    <span className="role-chip">تظلم — يعاد فحص القرار</span>
                  )}
                </div>
              </div>
            ))
          ) : (
            <Empty text="لا توجد شكاوى" />
          )}
        </Panel>
      )}

      {tab === "reports" && reports && (
        <>
          <div className="row g-3 mb-4">
            <Stat label="العملاء" value={reports.customers} icon={Users} />
            <Stat
              label="إجمالي الحجوزات"
              value={reports.bookings}
              icon={CalendarCheck}
            />
            <Stat
              label="مكتملة"
              value={reports.completed}
              icon={CheckCircle2}
            />
            <Stat
              label="نتائج بانتظار مراجعة"
              value={reports.pendingReviews}
              icon={Clock}
            />
          </div>
          <div className="row g-3 mb-4">
            <Stat
              label="طلبات متأخرة (حضور بلا نتيجة)"
              value={reports.lateOrders}
              icon={AlertTriangle}
            />
            <Stat
              label="معدل الإلغاء والرفض"
              value={`${reports.cancellationRate}%`}
              icon={Ban}
            />
            <Stat
              label="معدل عدم الحضور"
              value={`${reports.noShowRate}%`}
              icon={Ban}
            />
            <Stat
              label="إجمالي النتائج"
              value={reports.rejected || 0}
              icon={FileText}
            />
          </div>
          <Panel title="أداء المعامل">
            <div className="table-responsive">
              <table className="table">
                <thead>
                  <tr>
                    <th>المعمل</th>
                    <th>الطلبات</th>
                    <th>مكتملة</th>
                    <th>ملغاة/مرفوضة</th>
                    <th>متوسط زمن الإكمال (ساعة)</th>
                    <th>الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {(reports.labs || []).map((l) => (
                    <tr key={l.id}>
                      <td>{l.name}</td>
                      <td>{l.total}</td>
                      <td>{l.completed}</td>
                      <td>{l.cancelled}</td>
                      <td>{l.avgCompletionHours ?? "—"}</td>
                      <td>{l.active ? "نشط" : "موقوف"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel title="أداء الأطباء">
            <div className="table-responsive">
              <table className="table">
                <thead>
                  <tr>
                    <th>الطبيب</th>
                    <th>التخصص</th>
                    <th>المراجعات</th>
                    <th>متوسط زمن المراجعة</th>
                  </tr>
                </thead>
                <tbody>
                  {(reports.doctors || []).map((d) => (
                    <tr key={d.id}>
                      <td>{d.name}</td>
                      <td>{d.specialty || "—"}</td>
                      <td>{d.reviews}</td>
                      <td>{d.avgReviewHours ?? "—"} ساعة</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel title="الباقات الأكثر طلبًا">
            {(reports.topPackages || []).length ? (
              <div className="table-responsive">
                <table className="table">
                  <thead>
                    <tr>
                      <th>الباقة</th>
                      <th>عدد الطلبات</th>
                      <th>الإيراد</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.topPackages.map((p) => (
                      <tr key={p._id}>
                        <td>{p._id || "—"}</td>
                        <td>{p.count}</td>
                        <td>{p.revenue} جنيه</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty />
            )}
          </Panel>
        </>
      )}

      {tab === "financial" && fin && (
        <>
          <Panel title="إعدادات النظام المالي">
            {settings && (
              <form onSubmit={saveSettings} className="row g-3 align-items-end">
                <div className="col-md-4">
                  <label className="form-label">
                    نسبة عمولة المنصة (من قيمة الباقة)
                  </label>
                  <input
                    aria-label="نسبة عمولة المنصة (من قيمة الباقة)"
                    className="form-control"
                    type="number"
                    step="0.001"
                    min="0"
                    max="0.9"
                    value={settings.commissionRate}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        commissionRate: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="col-md-4">
                  <button className="btn btn-primary">حفظ النسبة</button>
                </div>
                <div className="col-12">
                  <small className="text-muted">
                    النسبة الحالية {(settings.commissionRate * 100).toFixed(1)}%
                    — تسري على الطلبات الجديدة فقط؛ كل طلب يحفظ لقطته المالية
                    وقت إنشائه.
                  </small>
                </div>
              </form>
            )}
          </Panel>
          <div className="row g-3 mb-4">
            <Stat
              label="إجمالي قيمة الطلبات"
              value={`${fin.totals.grossRevenue} ج`}
              icon={TrendingUp}
            />
            <Stat
              label="عمولة المنصة"
              value={`${fin.totals.commission} ج`}
              icon={ReceiptText}
            />
            <Stat
              label="مستحقات المعامل"
              value={`${fin.totals.labDues} ج`}
              icon={FlaskConical}
            />
            <Stat
              label="أتعاب الأطباء"
              value={`${fin.totals.doctorFees} ج`}
              icon={Stethoscope}
            />
          </div>
          <div className="row g-3 mb-4">
            <Stat
              label="محصل فعلي (عند الحضور)"
              value={`${fin.totals.collected} ج (${fin.totals.collectedCount})`}
              icon={CheckCircle2}
            />
            <Stat
              label="مسترد"
              value={`${fin.totals.refunded} ج (${fin.totals.refundedCount})`}
              icon={RotateCcw}
            />
            <Stat
              label="طلبات مدفوعة"
              value={fin.totals.ordersWithPayment}
              icon={FileText}
            />
            <Stat
              label="إجمالي الطلبات"
              value={fin.totals.orders}
              icon={CalendarCheck}
            />
          </div>
          <div className="notice notice-info mb-4">
            الدفع التشغيلي عند الحضور يُسجل من المعمل بفاتورة، ويمكن للعميل أيضًا
            الدفع المسبق من محفظته (تبويب المحافظ والمالية). العمولة تُحسب مرة
            واحدة عند إنشاء كل طلب من اللقطة المالية المحفوظة، وأموال العملاء
            التزام مالي لا إيراد للمنصة.
          </div>
          <Panel title="مستحقات المعامل">
            <div className="table-responsive">
              <table className="table">
                <thead>
                  <tr>
                    <th>المعمل</th>
                    <th>الطلبات</th>
                    <th>قيمة الطلبات</th>
                    <th>مستحقات المعمل</th>
                  </tr>
                </thead>
                <tbody>
                  {(fin.perLab || []).map((l) => (
                    <tr key={l.id}>
                      <td>{l.name}</td>
                      <td>{l.orders}</td>
                      <td>{l.gross}</td>
                      <td>{l.labDues}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel title="أتعاب الأطباء">
            <div className="table-responsive">
              <table className="table">
                <thead>
                  <tr>
                    <th>الطبيب</th>
                    <th>الطلبات</th>
                    <th>الأتعاب</th>
                  </tr>
                </thead>
                <tbody>
                  {(fin.perDoctor || []).map((d) => (
                    <tr key={d.id}>
                      <td>{d.name}</td>
                      <td>{d.orders}</td>
                      <td>{d.fees}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}

      {tab === "wallets" && <AdminWallets />}

      {tab === "audit" && (
        <Panel title="سجل التدقيق (من فعل ماذا ومتى ولماذا)">
          {logs.map((l) => (
            <div className="note-item" key={l._id}>
              <b>{l.action}</b> · {l.actorName || "مستخدم"} (
              {l.actorRole || "—"})<p className="mb-1">{l.details}</p>
              <small>
                {fmt(l.createdAt)} · {l.entityType}
              </small>
            </div>
          ))}
          {!logs.length && <Empty text="لا توجد أحداث مسجلة بعد" />}
        </Panel>
      )}

      {tab === "messages" && (
        <Panel title={`رسائل التواصل (${messages.length})`}>
          {messages.map((m) => (
            <div className="note-item" key={m._id}>
              <div className="d-flex justify-content-between">
                <b>
                  {m.subject || "رسالة تواصل"} — {m.name}
                </b>
                <span className="role-chip">{m.status}</span>
              </div>
              <p>{m.message}</p>
              <small>
                {m.email} · {fmt(m.createdAt)}
              </small>
              <div className="d-flex gap-2 mt-2 flex-wrap">
                <button
                  className="btn btn-sm btn-outline-primary"
                  onClick={() => updateMessage(m._id, "read", m.adminNote)}
                >
                  تمت القراءة
                </button>
                <button
                  className="btn btn-sm btn-outline-success"
                  onClick={() => updateMessage(m._id, "replied", m.adminNote)}
                >
                  تم الرد
                </button>
                <button
                  className="btn btn-sm btn-outline-secondary"
                  onClick={() => updateMessage(m._id, "closed", m.adminNote)}
                >
                  إغلاق
                </button>
              </div>
              <form
                className="mt-2 d-flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  updateMessage(m._id, m.status, e.target.note.value);
                }}
              >
                <input
                  aria-label="ملاحظة إدارية"
                  className="form-control form-control-sm"
                  name="note"
                  defaultValue={m.adminNote || ""}
                  placeholder="ملاحظة إدارية"
                />
                <button className="btn btn-sm btn-primary">حفظ الملاحظة</button>
              </form>
            </div>
          ))}
          {!messages.length && <Empty text="لا توجد رسائل واردة" />}
        </Panel>
      )}
    </>
  );
}

function UserAdminTable({ users }) {
  return users.length ? (
    <div className="table-responsive">
      <table className="table">
        <thead>
          <tr>
            <th>الاسم</th>
            <th>البريد</th>
            <th>الدور</th>
            <th>التخصص</th>
            <th>الحالة</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u._id}>
              <td>{u.name}</td>
              <td>{u.email}</td>
              <td>
                <span className="role-chip">
                  {{
                    patient: "مريض",
                    doctor: "طبيب",
                    laboratory: "معمل",
                    admin: "إدارة",
                  }[u.role] || u.role}
                </span>
              </td>
              <td className="small">{u.specialty || "—"}</td>
              <td>{u.active ? "نشط" : "موقوف"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty />
  );
}

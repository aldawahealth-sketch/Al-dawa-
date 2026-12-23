import { useEffect, useState } from "react";
import {
  Package,
  CalendarCheck,
  UserRound,
  FileText,
  Ban,
  CheckCircle2,
  Clock,
  Hourglass,
  XCircle,
  CalendarPlus,
  Users,
  Stethoscope,
  ReceiptText,
  Repeat,
  Wallet,
} from "lucide-react";
import { Link } from "react-router-dom";
import api, { openReportFile } from "../api";
import { PageTitle, Loading, Empty, Notice } from "../components/UI";

const fmt = (d) => (d ? new Date(d).toLocaleString("ar-EG") : "—");
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("ar-EG") : "—");
const slotLabel = (s) => (s ? `${fmtDate(s.date)} — ${s.time}` : "—");
const orderStatus = {
  pending: { label: "بانتظار تأكيد المعمل", cls: "role-chip" },
  confirmed: { label: "مؤكد — بانتظار الحضور", cls: "role-chip" },
  attended: { label: "تم تسجيل الحضور", cls: "role-chip" },
  results_uploaded: { label: "بانتظار مراجعة الطبيب", cls: "role-chip" },
  completed: { label: "مكتمل — تم رفع النتيجة", cls: "role-chip" },
  reschedule_requested: {
    label: "طلب إعادة جدولة قيد المراجعة",
    cls: "role-chip",
  },
  rescheduled: { label: "أُعيدت الجدولة — موعد جديد", cls: "role-chip" },
  no_show: { label: "لم يُسجل الحضور", cls: "role-chip" },
  rejected: { label: "مرفوض من المعمل", cls: "role-chip" },
  cancelled: { label: "ملغى", cls: "role-chip" },
};
const paymentLabels = {
  unpaid: "غير مدفوع",
  paid_at_attendance: "مدفوع عند الحضور",
  refunded: "مسترد",
  waived: "معفى",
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

/* ================= صفحة العميل: الباقات والحجوزات ================= */
export function PatientBooking() {
  const [plans, setPlans] = useState([]);
  const [labs, setLabs] = useState([]);
  const [slots, setSlots] = useState([]);
  const [orders, setOrders] = useState([]);
  const [beneficiaries, setBeneficiaries] = useState([]);
  const [labId, setLabId] = useState("");
  const [rescheduleFor, setRescheduleFor] = useState(null);
  const [rescheduleForm, setRescheduleForm] = useState({
    newSlotId: "",
    reason: "",
  });
  const [form, setForm] = useState({
    planId: "",
    slotId: "",
    beneficiaryId: "self",
    patientNote: "",
  });
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [wallet, setWallet] = useState(null);
  const [paying, setPaying] = useState("");

  const load = () => {
    Promise.all([
      api.get("/patients/plans"),
      api.get("/patients/labs"),
      api.get("/patients/orders"),
      api.get("/patients/beneficiaries"),
      api.get("/wallet").catch(() => null),
    ])
      .then(([p, l, o, b, w]) => {
        setPlans(p.data.plans || []);
        setLabs(l.data.labs || []);
        setOrders(o.data.orders || []);
        setBeneficiaries(b.data.beneficiaries || []);
        if (l.data.labs?.length === 1) setLabId(l.data.labs[0]._id);
        if (w?.data?.wallet) setWallet(w.data.wallet);
      })
      .catch((e) => setErr(e.response?.data?.message || "تعذر تحميل البيانات"))
      .finally(() => setLoaded(true));
  };
  useEffect(() => {
    load();
  }, []);

  const payFromWallet = async (o) => {
    if (
      !window.confirm(
        `دفع ${o.financial?.price ?? o.planSnapshot?.price ?? ""} ج من رصيد محفظتك لهذا الطلب؟`,
      )
    )
      return;
    setPaying(o._id);
    setMsg("");
    setErr("");
    try {
      const r = await api.post(`/wallet/pay-order/${o._id}`);
      setMsg(r.data.message);
      const w = await api.get("/wallet");
      if (w.data?.wallet) setWallet(w.data.wallet);
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر الدفع من المحفظة");
    } finally {
      setPaying("");
    }
  };

  // مواعيد المعمل المختار فقط (عزل بيانات كل معمل)
  useEffect(() => {
    if (!labId) {
      setSlots([]);
      return;
    }
    api
      .get(`/patients/slots?laboratoryId=${labId}`)
      .then((r) => setSlots(r.data.slots || []))
      .catch(() => setSlots([]));
    setForm((f) => ({ ...f, slotId: "" }));
  }, [labId]);

  const submit = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    setBusy(true);
    try {
      const r = await api.post("/patients/orders", form);
      setMsg(r.data.message || "تم إنشاء طلب الحجز");
      setForm({
        planId: "",
        slotId: "",
        beneficiaryId: "self",
        patientNote: "",
      });
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر إنشاء الطلب");
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (id) => {
    if (!window.confirm("إلغاء هذا الطلب؟")) return;
    try {
      await api.patch(`/patients/orders/${id}/cancel`);
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر الإلغاء");
    }
  };
  const submitReschedule = async (e) => {
    e.preventDefault();
    try {
      const r = await api.patch(
        `/patients/orders/${rescheduleFor._id}/reschedule`,
        rescheduleForm,
      );
      setMsg(r.data.message || "تم إرسال طلب إعادة الجدولة");
      setRescheduleFor(null);
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر إرسال الطلب");
    }
  };

  const selectedSlot = slots.find((s) => s._id === form.slotId);
  const selectedLab = labs.find((l) => l._id === labId);
  return (
    <>
      <PageTitle
        title="الباقات والحجوزات"
        description="اختر باقتك، حدد المستفيد من أسرته، واحجز موعدًا متاحًا لدى المعمل."
      />
      <Notice message={err} type="error" />
      <Notice message={msg} type="success" />
      {wallet && (
        <div className="panel mb-4">
          <div className="d-flex flex-wrap gap-3 align-items-center justify-content-between">
            <div className="d-flex align-items-center gap-2">
              <span className="float-icon" style={{ width: 40, height: 40 }}>
                <Wallet size={18} />
              </span>
              <div>
                <b>
                  رصيد محفظتك:{" "}
                  {wallet.available?.toLocaleString("en-EG", {
                    minimumFractionDigits: 2,
                  })}{" "}
                  ج.م
                </b>
                <small className="d-block text-muted">
                  يمكنك الدفع المسبق لطلباتك من المحفظة — شحن المحفظة من صفحة
                  «محفظتي».
                </small>
              </div>
            </div>
            <Link
              className="btn btn-outline-primary btn-sm"
              to="/dashboard/wallet"
            >
              إدارة المحفظة
            </Link>
          </div>
        </div>
      )}
      <Panel title="الباقات النشطة">
        {!loaded ? (
          <Loading />
        ) : plans.length ? (
          <div className="row g-4 justify-content-center">
            {plans.map((p) => (
              <div className="col-md-6 col-lg-4" key={p._id}>
                <div className="package-card">
                  <span className="package-name">{p.name}</span>
                  <div className="package-price">
                    {p.price === 0 ? (
                      "مجاني"
                    ) : (
                      <>
                        <bdi>{p.price}</bdi> <small>جنيه</small>
                      </>
                    )}
                  </div>
                  {p.durationDays ? (
                    <small className="text-muted">
                      المدة: {p.durationDays} يوم
                    </small>
                  ) : null}
                  {!!(p.analyses || []).length && (
                    <ul className="small text-muted mb-0 ps-3">
                      {p.analyses.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  )}
                  <button
                    type="button"
                    className="btn btn-outline-primary btn-sm"
                    onClick={() => setForm({ ...form, planId: p._id })}
                  >
                    اختيار هذه الباقة
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Empty text="لا توجد باقات نشطة حاليًا — يمكن للإدارة أو المعمل إضافة الباقات" />
        )}
      </Panel>
      <Panel title="إنشاء طلب حجز">
        <form onSubmit={submit}>
          <div className="row g-3">
            <div className="col-md-6">
              <label className="form-label">المعمل</label>
              <select
                aria-label="المعمل"
                className="form-select"
                required
                value={labId}
                onChange={(e) => setLabId(e.target.value)}
              >
                <option value="">اختر المعمل</option>
                {labs.map((l) => (
                  <option key={l._id} value={l._id}>
                    {l.name}
                  </option>
                ))}
              </select>
              {labs.length > 1 && (
                <small className="text-muted d-block mt-1">
                  تدعم المنصة أكثر من معمل — اختر المعمل لعرض مواعيده المتاحة.
                </small>
              )}
            </div>
            <div className="col-md-6">
              <label className="form-label">الباقة</label>
              <select
                aria-label="الباقة"
                className="form-select"
                required
                value={form.planId}
                onChange={(e) => setForm({ ...form, planId: e.target.value })}
              >
                <option value="">اختر الباقة</option>
                {plans.map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.name} — {p.price === 0 ? "مجاني" : p.price + " جنيه"}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-md-6">
              <label className="form-label">المستفيد من الفحص</label>
              <select
                aria-label="المستفيد من الفحص"
                className="form-select"
                required
                value={form.beneficiaryId}
                onChange={(e) =>
                  setForm({ ...form, beneficiaryId: e.target.value })
                }
              >
                {beneficiaries.map((b) => (
                  <option key={b._id} value={b._id}>
                    {b._id === "self"
                      ? `أنا (${b.name})`
                      : `${b.name} (${b.relationLabel || b.relation})`}
                  </option>
                ))}
              </select>
              <small className="text-muted d-block mt-1">
                تُربط النتيجة والمراجعة الطبية بالملف الصحي للمستفيد نفسه.
              </small>
            </div>
            <div className="col-md-6">
              <label className="form-label">
                الموعد المتاح {selectedLab ? `— ${selectedLab.name}` : ""}
              </label>
              <select
                aria-label="الموعد المتاح"
                className="form-select"
                required
                value={form.slotId}
                onChange={(e) => setForm({ ...form, slotId: e.target.value })}
                disabled={!labId}
              >
                <option value="">
                  {labId ? "اختر الموعد" : "اختر المعمل أولًا"}
                </option>
                {slots.map((s) => (
                  <option key={s._id} value={s._id}>
                    {slotLabel(s)}
                    {s.capacity > 1 ? ` (متاح ${s.capacity - s.booked})` : ""}
                  </option>
                ))}
              </select>
              {labId && !slots.length && (
                <small className="text-muted d-block mt-1">
                  لا توجد مواعيد متاحة لدى هذا المعمل حاليًا.
                </small>
              )}
            </div>
            <div className="col-12">
              <label className="form-label">ملاحظات للمعمل (اختياري)</label>
              <textarea
                aria-label="ملاحظات للمعمل (اختياري)"
                className="form-control"
                rows="2"
                value={form.patientNote}
                onChange={(e) =>
                  setForm({ ...form, patientNote: e.target.value })
                }
                placeholder="أي تفاصيل تود إبلاغ المعمل بها"
              />
            </div>
            <div className="col-12">
              <button
                className="btn btn-primary"
                disabled={busy || !slots.length || !labId}
              >
                {busy ? "جاري الإرسال..." : "إنشاء طلب الحجز"}
              </button>
            </div>
          </div>
        </form>
      </Panel>
      <Panel title={`طلباتي (${orders.length})`}>
        {orders.length ? (
          <div className="table-responsive">
            <table className="table align-middle">
              <thead>
                <tr>
                  <th>الباقة</th>
                  <th>المستفيد</th>
                  <th>الموعد</th>
                  <th>الطبيب المسؤول</th>
                  <th>الحالة</th>
                  <th>الدفع</th>
                  <th>النتيجة</th>
                  <th>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o._id}>
                    <td>{o.planSnapshot?.name || o.planId?.name || "باقة"}</td>
                    <td>
                      {o.beneficiaryId?.name || o.beneficiaryName}
                      {o.beneficiaryId?.relationLabel ? (
                        <small className="d-block text-muted">
                          {o.beneficiaryId.relationLabel}
                        </small>
                      ) : null}
                    </td>
                    <td>{slotLabel(o.slotId)}</td>
                    <td>{o.doctorId?.name || "—"}</td>
                    <td>
                      <span className="role-chip">
                        {orderStatus[o.status]?.label || o.status}
                      </span>
                      {o.rescheduleRequestedSlotId?.date && (
                        <small className="d-block text-muted mt-1">
                          موعد مقترح: {slotLabel(o.rescheduleRequestedSlotId)}
                        </small>
                      )}
                      {(o.rejectReason || o.noShowReason || o.cancelReason) && (
                        <small className="d-block text-muted mt-1">
                          السبب:{" "}
                          {o.rejectReason || o.noShowReason || o.cancelReason}
                        </small>
                      )}
                    </td>
                    <td>
                      <span className="role-chip">
                        {paymentLabels[o.paymentStatus] || o.paymentStatus}
                      </span>
                      {o.invoiceNo && (
                        <small className="d-block text-muted">
                          {o.invoiceNo}
                        </small>
                      )}
                      {o.paymentStatus === "unpaid" &&
                        ["pending", "confirmed", "rescheduled"].includes(
                          o.status,
                        ) && (
                          <button
                            className="btn btn-sm btn-outline-success mt-1 d-block"
                            disabled={paying === o._id}
                            onClick={() => payFromWallet(o)}
                          >
                            {paying === o._id ? "..." : "الدفع من المحفظة"}
                          </button>
                        )}
                    </td>
                    <td>
                      {o.resultId ? (
                        <button
                          className="btn btn-sm btn-outline-primary"
                          onClick={() =>
                            openReportFile(o.resultId._id).catch(() =>
                              setErr("تعذر فتح التقرير"),
                            )
                          }
                        >
                          عرض النتيجة
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="d-flex gap-1 flex-wrap">
                      {[
                        "pending",
                        "confirmed",
                        "reschedule_requested",
                      ].includes(o.status) && (
                        <>
                          <button
                            className="btn btn-sm btn-outline-danger"
                            onClick={() => cancel(o._id)}
                          >
                            إلغاء
                          </button>
                          {o.status !== "reschedule_requested" && (
                            <button
                              className="btn btn-sm btn-outline-secondary"
                              onClick={() => {
                                setRescheduleFor(o);
                                setRescheduleForm({
                                  newSlotId: "",
                                  reason: "",
                                });
                              }}
                            >
                              <Repeat size={14} /> إعادة جدولة
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty text="لم تنشئ أي طلب حجز بعد" />
        )}
      </Panel>
      {rescheduleFor && (
        <Panel
          title={`طلب إعادة جدولة: ${rescheduleFor.planSnapshot?.name || ""}`}
          extra={
            <button
              className="btn btn-sm btn-light"
              onClick={() => setRescheduleFor(null)}
            >
              إغلاق
            </button>
          }
        >
          <form onSubmit={submitReschedule}>
            <div className="row g-3">
              <div className="col-md-6">
                <label className="form-label">الموعد الجديد المطلوب</label>
                <select
                  aria-label="الموعد الجديد المطلوب"
                  className="form-select"
                  required
                  value={rescheduleForm.newSlotId}
                  onChange={(e) =>
                    setRescheduleForm({
                      ...rescheduleForm,
                      newSlotId: e.target.value,
                    })
                  }
                >
                  <option value="">اختر الموعد الجديد</option>
                  {slots
                    .filter((s) => s._id !== rescheduleFor.slotId?._id)
                    .map((s) => (
                      <option key={s._id} value={s._id}>
                        {slotLabel(s)}
                      </option>
                    ))}
                </select>
              </div>
              <div className="col-md-6">
                <label className="form-label">سبب إعادة الجدولة</label>
                <input
                  aria-label="سبب إعادة الجدولة"
                  className="form-control"
                  required
                  value={rescheduleForm.reason}
                  onChange={(e) =>
                    setRescheduleForm({
                      ...rescheduleForm,
                      reason: e.target.value,
                    })
                  }
                  placeholder="اكتب السبب"
                />
              </div>
              <div className="col-12">
                <button className="btn btn-primary">إرسال الطلب للمعمل</button>
              </div>
            </div>
          </form>
        </Panel>
      )}
      <div className="dashboard-tip">
        <b>الدفع والفواتير</b>
        <p>
          يمكنك الدفع المسبق من محفظتك فور إنشاء الطلب (تصدر فاتورة فورًا)، أو
          الدفع نقديًا عند الحضور حيث يسجله المعمل بفاتورة رسمية.
        </p>
      </div>
    </>
  );
}

/* ================= صفحة المعمل: طلبات الحجوزات والمواعيد ================= */
export function LabOrders() {
  const [orders, setOrders] = useState([]);
  const [stats, setStats] = useState({});
  const [slots, setSlots] = useState([]);
  const [filters, setFilters] = useState({
    status: "",
    date: "",
    search: "",
    page: 1,
  });
  const [pagination, setPagination] = useState({ pages: 1, total: 0 });
  const [slotForm, setSlotForm] = useState({
    date: "",
    time: "09:00",
    capacity: 1,
    note: "",
    durationMinutes: 15,
  });
  const [actionFor, setActionFor] = useState(null); // {order, action}
  const [actionNote, setActionNote] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [loaded, setLoaded] = useState(false);

  const load = () => {
    const q = new URLSearchParams();
    if (filters.status) q.set("status", filters.status);
    if (filters.date) q.set("date", filters.date);
    if (filters.search) q.set("search", filters.search);
    q.set("page", filters.page);
    q.set("limit", 20);
    Promise.all([
      api.get(`/lab/orders?${q.toString()}`),
      api.get("/lab/slots"),
      api.get("/lab/stats"),
    ])
      .then(([o, s, st]) => {
        setOrders(o.data.orders || []);
        setPagination(o.data.pagination || { pages: 1, total: 0 });
        setSlots(s.data.slots || []);
        setStats(st.data.stats || {});
      })
      .catch((e) => setErr(e.response?.data?.message || "تعذر تحميل الطلبات"))
      .finally(() => setLoaded(true));
  };
  useEffect(() => {
    load();
  }, [filters.status, filters.date, filters.page]);

  const act = async (id, action, labNote) => {
    setMsg("");
    setErr("");
    try {
      await api.patch(`/lab/orders/${id}/status`, { action, labNote });
      setActionFor(null);
      setActionNote("");
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر تحديث الطلب");
    }
  };
  const runAction = async () => {
    if (["reject", "no_show"].includes(actionFor.action) && !actionNote.trim())
      return setErr("اكتب السبب المطلوب");
    await act(actionFor.order._id, actionFor.action, actionNote);
  };
  const addSlot = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      const r = await api.post("/lab/slots", slotForm);
      setMsg(r.data.message || "تم نشر الموعد");
      setSlotForm({
        date: "",
        time: "09:00",
        capacity: 1,
        note: "",
        durationMinutes: 15,
      });
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر نشر الموعد");
    }
  };
  const delSlot = async (id) => {
    if (!window.confirm("حذف هذا الموعد؟")) return;
    try {
      await api.delete(`/lab/slots/${id}`);
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر حذف الموعد");
    }
  };
  const toggleSlot = async (s) => {
    try {
      const r = await api.patch(`/lab/slots/${s._id}`, { closed: !s.closed });
      setMsg(r.data.message);
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر تحديث الموعد");
    }
  };

  return (
    <>
      <PageTitle
        title="طلبات الحجوزات"
        description="متابعة طلبات الباقات وتأكيد الحضور وإعادة الجدولة وتسجيل الدفع، مع إدارة المواعيد والسعة."
      />
      <Notice message={err} type="error" />
      <Notice message={msg} type="success" />
      <div className="row g-3 mb-4">
        <div className="col-md-2 col-6">
          <div className="stat-card">
            <span>
              <Hourglass />
            </span>
            <div>
              <small>طلبات جديدة</small>
              <h3>{stats.pending || 0}</h3>
            </div>
          </div>
        </div>
        <div className="col-md-2 col-6">
          <div className="stat-card">
            <span>
              <CheckCircle2 />
            </span>
            <div>
              <small>مؤكدة</small>
              <h3>{stats.confirmed || 0}</h3>
            </div>
          </div>
        </div>
        <div className="col-md-2 col-6">
          <div className="stat-card">
            <span>
              <CalendarCheck />
            </span>
            <div>
              <small>حجوزات اليوم</small>
              <h3>{stats.todaysOrders || 0}</h3>
            </div>
          </div>
        </div>
        <div className="col-md-2 col-6">
          <div className="stat-card">
            <span>
              <FileText />
            </span>
            <div>
              <small>بانتظار رفع نتائج</small>
              <h3>{stats.awaitingResults || 0}</h3>
            </div>
          </div>
        </div>
        <div className="col-md-2 col-6">
          <div className="stat-card">
            <span>
              <Clock />
            </span>
            <div>
              <small>نتائج متأخرة</small>
              <h3>{stats.lateResults || 0}</h3>
            </div>
          </div>
        </div>
        <div className="col-md-2 col-6">
          <div className="stat-card">
            <span>
              <XCircle />
            </span>
            <div>
              <small>عدم حضور</small>
              <h3>{stats.noShow || 0}</h3>
            </div>
          </div>
        </div>
      </div>
      <Panel
        title={`الطلبات (${pagination.total || 0})`}
        extra={
          <Link
            className="btn btn-sm btn-outline-primary"
            to="/dashboard/history"
          >
            سجل النتائج
          </Link>
        }
      >
        <div className="row g-2 mb-3">
          <div className="col-md-4">
            <input
              aria-label="بحث باسم العميل أو المستفيد"
              className="form-control"
              placeholder="بحث باسم العميل أو المستفيد"
              value={filters.search}
              onChange={(e) => {
                setFilters((f) => ({ ...f, search: e.target.value, page: 1 }));
                if (!e.target.value) load();
              }}
              onBlur={load}
              onKeyDown={(e) => e.key === "Enter" && load()}
            />
          </div>
          <div className="col-md-4">
            <select
              aria-label="حالة الطلب"
              className="form-select"
              value={filters.status}
              onChange={(e) =>
                setFilters((f) => ({ ...f, status: e.target.value, page: 1 }))
              }
            >
              <option value="">كل الحالات</option>
              <option value="pending">بانتظار التأكيد</option>
              <option value="confirmed">مؤكدة</option>
              <option value="reschedule_requested">طلبات إعادة جدولة</option>
              <option value="rescheduled">مُعاد جدولتها</option>
              <option value="attended">تم الحضور</option>
              <option value="completed">مكتملة</option>
              <option value="no_show">عدم حضور</option>
              <option value="rejected">مرفوضة</option>
              <option value="cancelled">ملغاة</option>
            </select>
          </div>
          <div className="col-md-4">
            <input
              aria-label="تاريخ الموعد"
              className="form-control"
              type="date"
              value={filters.date}
              onChange={(e) =>
                setFilters((f) => ({ ...f, date: e.target.value, page: 1 }))
              }
              title="تصفية بتاريخ الموعد"
            />
          </div>
        </div>
        {!loaded ? (
          <Loading />
        ) : orders.length ? (
          <div className="table-responsive">
            <table className="table align-middle">
              <thead>
                <tr>
                  <th>المريض</th>
                  <th>المستفيد</th>
                  <th>الموعد</th>
                  <th>الطبيب</th>
                  <th>الدفع</th>
                  <th>الحالة</th>
                  <th>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr
                    key={o._id}
                    className={
                      o.slotId?.date && o.status === "attended"
                        ? "table-light"
                        : ""
                    }
                  >
                    <td>
                      {o.patientId?.name}
                      <small className="d-block text-muted">
                        {o.patientId?.email}
                      </small>
                    </td>
                    <td>
                      <b>{o.beneficiaryId?.name || o.beneficiaryName}</b>
                      {o.beneficiaryId?.relationLabel && (
                        <small className="d-block text-muted">
                          {o.beneficiaryId.relationLabel}
                          {o.beneficiaryAge ? ` — ${o.beneficiaryAge} عام` : ""}
                        </small>
                      )}
                    </td>
                    <td>
                      {slotLabel(o.slotId)}
                      <small className="d-block text-muted">
                        {o.planSnapshot?.name}
                      </small>
                      {o.rescheduleRequestedSlotId?.date && (
                        <div className="notice notice-info mt-1 p-2 small">
                          طلب إعادة جدولة إلى{" "}
                          {slotLabel(o.rescheduleRequestedSlotId)}
                          <br />
                          {o.rescheduleReason}
                        </div>
                      )}
                    </td>
                    <td>{o.doctorId?.name || "—"}</td>
                    <td>
                      <span className="role-chip">
                        {paymentLabels[o.paymentStatus] || o.paymentStatus}
                      </span>
                      {o.invoiceNo && (
                        <small className="d-block text-muted">
                          {o.invoiceNo}
                        </small>
                      )}
                    </td>
                    <td>
                      <span className="role-chip">
                        {orderStatus[o.status]?.label || o.status}
                      </span>
                      {o.patientNote && (
                        <small className="d-block text-muted mt-1">
                          ملاحظة العميل: {o.patientNote}
                        </small>
                      )}
                      {o.resultId && (
                        <small className="d-block text-muted">
                          النتيجة مرفوعة ✓
                        </small>
                      )}
                    </td>
                    <td className="d-flex gap-1 flex-wrap">
                      {o.status === "pending" && (
                        <>
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={() => act(o._id, "confirm")}
                          >
                            تأكيد
                          </button>
                          <button
                            className="btn btn-sm btn-outline-danger"
                            onClick={() => {
                              setActionFor({ order: o, action: "reject" });
                              setActionNote("");
                            }}
                          >
                            رفض
                          </button>
                        </>
                      )}
                      {o.status === "confirmed" && (
                        <>
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={() => act(o._id, "attend")}
                          >
                            <CheckCircle2 size={14} /> تأكيد الحضور
                          </button>
                          <button
                            className="btn btn-sm btn-outline-secondary"
                            onClick={() => {
                              setActionFor({ order: o, action: "no_show" });
                              setActionNote("");
                            }}
                          >
                            عدم حضور
                          </button>
                        </>
                      )}
                      {o.status === "reschedule_requested" && (
                        <>
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={() => act(o._id, "approve_reschedule")}
                          >
                            موافقة إعادة الجدولة
                          </button>
                          <button
                            className="btn btn-sm btn-outline-secondary"
                            onClick={() => {
                              setActionFor({
                                order: o,
                                action: "reject_reschedule",
                              });
                              setActionNote("");
                            }}
                          >
                            رفضها
                          </button>
                        </>
                      )}
                      {o.status === "attended" && (
                        <>
                          <Link
                            className="btn btn-sm btn-primary"
                            to="/dashboard/upload"
                          >
                            رفع النتيجة
                          </Link>
                          {o.paymentStatus === "unpaid" && null}
                        </>
                      )}
                      {[
                        "completed",
                        "rejected",
                        "cancelled",
                        "no_show",
                      ].includes(o.status) && (
                        <span className="text-muted small">—</span>
                      )}
                    </td>
                  </tr>
                ))}
                {actionFor && (
                  <tr>
                    <td colSpan="7" className="bg-light">
                      <div className="d-flex gap-2 align-items-center flex-wrap">
                        <b className="small">
                          {actionFor.action === "reject"
                            ? "سبب رفض الطلب (مطلوب):"
                            : actionFor.action === "no_show"
                              ? "سبب عدم الحضور (مطلوب):"
                              : "ملاحظة (اختيارية):"}
                        </b>
                        <input
                          aria-label="ملاحظة الإجراء"
                          className="form-control"
                          style={{ maxWidth: 420 }}
                          value={actionNote}
                          onChange={(e) => setActionNote(e.target.value)}
                          placeholder={
                            actionFor.action === "no_show"
                              ? "مثال: لم يحضر دون إخطار"
                              : "اكتب السبب"
                          }
                        />
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={runAction}
                        >
                          تنفيذ
                        </button>
                        <button
                          className="btn btn-sm btn-light"
                          onClick={() => setActionFor(null)}
                        >
                          إلغاء
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <div className="d-flex align-items-center justify-content-between mt-3">
              <button
                className="btn btn-outline-primary btn-sm"
                disabled={filters.page <= 1}
                onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}
              >
                السابق
              </button>
              <span>
                صفحة {filters.page} من {pagination.pages || 1}
              </span>
              <button
                className="btn btn-outline-primary btn-sm"
                disabled={filters.page >= (pagination.pages || 1)}
                onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}
              >
                التالي
              </button>
            </div>
          </div>
        ) : (
          <Empty text="لا توجد طلبات مطابقة" />
        )}
      </Panel>
      <Panel
        title="نشر موعد جديد"
        extra={<CalendarPlus size={18} className="text-primary" />}
      >
        <form onSubmit={addSlot} className="row g-3">
          <div className="col-md-3">
            <label className="form-label">التاريخ</label>
            <input
              aria-label="التاريخ"
              className="form-control"
              type="date"
              required
              value={slotForm.date}
              onChange={(e) =>
                setSlotForm({ ...slotForm, date: e.target.value })
              }
            />
          </div>
          <div className="col-md-2">
            <label className="form-label">الوقت</label>
            <input
              aria-label="الوقت"
              className="form-control"
              type="time"
              required
              value={slotForm.time}
              onChange={(e) =>
                setSlotForm({ ...slotForm, time: e.target.value })
              }
            />
          </div>
          <div className="col-md-2">
            <label className="form-label">السعة (عدد الأشخاص)</label>
            <input
              aria-label="السعة (عدد الأشخاص)"
              className="form-control"
              type="number"
              min="1"
              max="20"
              required
              value={slotForm.capacity}
              onChange={(e) =>
                setSlotForm({ ...slotForm, capacity: e.target.value })
              }
            />
          </div>
          <div className="col-md-2">
            <label className="form-label">مدة الموعد (دقيقة)</label>
            <input
              aria-label="مدة الموعد (دقيقة)"
              className="form-control"
              type="number"
              min="5"
              max="240"
              required
              value={slotForm.durationMinutes}
              onChange={(e) =>
                setSlotForm({ ...slotForm, durationMinutes: e.target.value })
              }
            />
          </div>
          <div className="col-md-3">
            <label className="form-label">ملاحظة (اختياري)</label>
            <input
              aria-label="ملاحظة (اختياري)"
              className="form-control"
              value={slotForm.note}
              onChange={(e) =>
                setSlotForm({ ...slotForm, note: e.target.value })
              }
            />
          </div>
          <div className="col-md-12">
            <button className="btn btn-primary">نشر الموعد</button>
          </div>
        </form>
      </Panel>
      <Panel title={`المواعيد المنشورة (${slots.length})`}>
        {slots.length ? (
          <div className="table-responsive">
            <table className="table align-middle">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>الوقت</th>
                  <th>المدة</th>
                  <th>السعة</th>
                  <th>المحجوز</th>
                  <th>الاستقبال</th>
                  <th>ملاحظة</th>
                  <th>إجراء</th>
                </tr>
              </thead>
              <tbody>
                {slots.map((s) => (
                  <tr key={s._id} className={s.closed ? "table-light" : ""}>
                    <td>{fmtDate(s.date)}</td>
                    <td>{s.time}</td>
                    <td>{s.durationMinutes || 15} د</td>
                    <td>{s.capacity}</td>
                    <td>{s.booked}</td>
                    <td>
                      {s.closed ? (
                        <span className="role-chip">مغلق</span>
                      ) : (
                        <span className="role-chip">مفتوح</span>
                      )}
                    </td>
                    <td className="small">{s.note || "—"}</td>
                    <td className="d-flex gap-1">
                      {!s.closed && (
                        <button
                          className="btn btn-sm btn-outline-secondary"
                          onClick={() => toggleSlot(s)}
                          title="إيقاف استقبال الحجوزات"
                        >
                          إغلاق الاستقبال
                        </button>
                      )}
                      {s.closed && (
                        <button
                          className="btn btn-sm btn-outline-primary"
                          onClick={() => toggleSlot(s)}
                        >
                          فتح الاستقبال
                        </button>
                      )}
                      {s.booked > 0 ? (
                        <span className="text-muted small">
                          عليه طلبات — لا يمكن الحذف
                        </span>
                      ) : (
                        <button
                          className="btn btn-sm btn-outline-danger"
                          onClick={() => delSlot(s._id)}
                        >
                          حذف
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty text="لم تنشر مواعيد بعد — انشر موعدًا ليتمكن المرضى من الحجز" />
        )}
      </Panel>
      <div className="dashboard-tip">
        <b>دورة الحجز</b>
        <p>
          تأكيد الطلب ← تسجيل الحضور يوم الفحص ← تسجيل الدفع عند الحضور ← رفع
          النتيجة من صفحة «رفع نتيجة» مربوطة بالطلب، فتكتمل الدورة وتصل المراجعة
          الطبية من الطبيب المسؤول.
        </p>
      </div>
    </>
  );
}

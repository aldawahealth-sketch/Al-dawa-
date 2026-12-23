import PlanApprovals from "../../components/PlanApprovals";
import { useState, useEffect } from "react";
import api, { openReportFile } from "../../api";
import { PageTitle, Notice, Empty, Loading } from "../../components/UI";
import { Stat, Panel, fmt, fmtDate, correctionLabels } from "./shared";
import {
  Clock,
  AlertTriangle,
  CheckCircle2,
  CalendarCheck,
  Eye,
  Send,
} from "lucide-react";
import {
  TestValuesTable,
  TestValuesTimeline,
} from "../../components/TestValuesPanel";

const reviewStatusLabels = {
  pending_review: "بانتظار المراجعة الطبية",
  under_review: "قيد المراجعة الطبية",
  review_completed: "مسودة جاهزة للإرسال",
  sent_to_patient: "أُرست للعميل",
  followup_required: "أُرست — متابعة مطلوبة",
  reopened_for_correction: "أُعيد فتحها للتصحيح",
};

/* ================= سير عمل الطبيب: قائمة المراجعات والدورة الطبية ================= */
export function DoctorWorkflow() {
  const [patients, setPatients] = useState([]),
    [selected, setSelected] = useState(null),
    [details, setDetails] = useState(null),
    [filter, setFilter] = useState("all"),
    [q, setQ] = useState(""),
    [err, setErr] = useState("");
  const [queue, setQueue] = useState(null);
  const [reviewCtx, setReviewCtx] = useState(null); // سياق مراجعة نتيجة
  const [reviewForm, setReviewForm] = useState({
    note: "",
    recommendations: "",
    followUpPlan: "",
    followUpDate: "",
  });
  const [draftInfo, setDraftInfo] = useState("");
  const loadQueue = () =>
    api
      .get("/doctor/queue")
      .then((r) => setQueue(r.data))
      .catch((e) =>
        setErr(e.response?.data?.message || "تعذر تحميل قائمة المراجعات"),
      );
  const load = () =>
    api
      .get("/doctor/patients")
      .then((r) => setPatients(r.data.patients || []))
      .catch((e) => setErr(e.response?.data?.message || "تعذر تحميل المرضى"));
  useEffect(() => {
    load();
    loadQueue();
  }, []);
  const open = async (p) => {
    setSelected(p);
    setDetails(null);
    try {
      const r = await api.get(`/doctor/patients/${p._id}`);
      setDetails(r.data);
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر تحميل ملف المريض");
    }
  };
  const openFile = async (id) => {
    try {
      await openReportFile(id);
    } catch {
      setErr("تعذر فتح ملف التقرير");
    }
  };
  const startReview = async (result) => {
    setErr("");
    setDraftInfo("");
    try {
      const r = await api.post(`/doctor/results/${result._id}/start-review`);
      setReviewCtx(r.data);
      setReviewForm((f) =>
        r.data.draft
          ? {
              note: r.data.draft.note || "",
              recommendations: r.data.draft.recommendations || "",
              followUpPlan: r.data.draft.followUpPlan || "",
              followUpDate: r.data.draft.followUpDate
                ? String(r.data.draft.followUpDate).slice(0, 10)
                : "",
            }
          : {
              ...f,
              note: "",
              recommendations: "",
              followUpPlan: "",
              followUpDate: "",
            },
      );
      loadQueue();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر فتح المراجعة");
    }
  };
  const saveDraft = async (e) => {
    e.preventDefault();
    setErr("");
    setDraftInfo("");
    try {
      await api.post(
        `/doctor/results/${reviewCtx.result._id}/review`,
        reviewForm,
      );
      setDraftInfo("تم حفظ مسودة المراجعة — لم تصل للعميل بعد.");
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر حفظ المسودة");
    }
  };
  const sendReview = async () => {
    if (
      !window.confirm(
        "اعتماد المراجعة وإرسالها للعميل؟ لا يمكن التراجع — أي تعديل يحتاج طلب تصحيح موثق.",
      )
    )
      return;
    try {
      // نحفظ أحدث نسخة من المسودة أولًا (يضمن وصول ما يراه الطبيب للعميل) ثم نعتمد وترسل
      const saveRes = await api.post(
        `/doctor/results/${reviewCtx.result._id}/review`,
        reviewForm,
      );
      const r = await api.patch(
        `/doctor/reviews/${saveRes.data.review._id}/send`,
        {},
      );
      setDraftInfo(r.data.message);
      setReviewCtx(null);
      loadQueue();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر الإرسال");
    }
  };
  const requestReupload = async (result) => {
    const reason = window.prompt("سبب طلب توضيح/إعادة رفع النتيجة من المعمل:");
    if (!reason?.trim()) return;
    try {
      const r = await api.post(
        `/doctor/results/${result._id}/request-reupload`,
        { reason },
      );
      setDraftInfo(r.data.message);
      loadQueue();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر إرسال الطلب");
    }
  };
  const filtered = patients.filter(
    (p) =>
      `${p.name} ${p.email}`.toLowerCase().includes(q.toLowerCase()) &&
      (filter === "all" ||
        (filter === "urgent" && p.hasCritical) ||
        (filter === "new" && !p.resultCount) ||
        (filter === "follow" && p.resultCount && !p.hasCritical)),
  );
  const pendingList = queue
    ? [...(queue.pending || []), ...(queue.reopened || []), ...(queue.inProgress || [])]
    : [];
  return (
    <>
      <PageTitle
        title="متابعة الحالات والمراجعات"
        description="قائمة انتظار المراجعات الطبية وملفات المتابعة حسب التقارير المسجلة."
      />
      <Notice message={err} type="error" />
      <PlanApprovals />
      {queue && (
        <div className="row g-3 mb-4">
          <Stat
            label="بانتظار مراجعتك"
            value={queue.stats.pendingReviews}
            icon={Clock}
          />
          <Stat
            label="نتائج حرجة عاجلة"
            value={queue.stats.criticalPending}
            icon={AlertTriangle}
          />
          <Stat
            label="مراجعات أرسلتها"
            value={queue.stats.completedReviews}
            icon={CheckCircle2}
          />
          <Stat
            label="متابعات قادمة"
            value={queue.stats.upcomingFollowUps}
            icon={CalendarCheck}
          />
        </div>
      )}
      {queue && queue.stats.criticalPending > 0 && (
        <div className="notice notice-error mb-4">
          <b>
            <AlertTriangle size={16} /> لديك {queue.stats.criticalPending} نتيجة
            حرجة بانتظار مراجعتك.
          </b>
          <p className="mb-0">
            تصنيف المعمل للنتيجة الحرجة ليس تشخيصًا طبيًا — راجع القيم والتاريخ
            الصحي وأعد التقييم.
          </p>
        </div>
      )}
      {queue && (
        <Panel title={`نتائج بانتظار المراجعة الطبية (${pendingList.length})`}>
          {pendingList.length ? (
            <div className="table-responsive">
              <table className="table align-middle">
                <thead>
                  <tr>
                    <th>المريض</th>
                    <th>التحليل</th>
                    <th>تاريخ الرفع</th>
                    <th>التصنيف</th>
                    <th>إجراء</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingList.map((r) => (
                    <tr key={r._id} className={r.critical ? "table-light" : ""}>
                      <td>{r.patientId?.name}</td>
                      <td>{r.testName}</td>
                      <td>{fmt(r.createdAt)}</td>
                      <td>
                        {r.critical ? (
                          <span className="role-chip">حرجة حسب المعمل</span>
                        ) : (
                          <span className="role-chip">عادية</span>
                        )}
                      </td>
                      <td className="d-flex gap-1 flex-wrap">
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => startReview(r)}
                        >
                          <Eye size={13} /> فتح ومراجعة
                        </button>
                        <button
                          className="btn btn-sm btn-outline-secondary"
                          onClick={() => requestReupload(r)}
                        >
                          طلب توضيح من المعمل
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty text="لا توجد نتائج بانتظار مراجعتك حاليًا" />
          )}
        </Panel>
      )}
      {reviewCtx && (
        <Panel
          title={`مراجعة طبية: ${reviewCtx.result.testName} — ${reviewCtx.patient?.name}`}
          extra={
            <button
              className="btn btn-sm btn-light"
              onClick={() => {
                setReviewCtx(null);
                setDraftInfo("");
              }}
            >
              إغلاق
            </button>
          }
        >
          <div className="table-responsive mb-3">
            <table className="table table-sm">
              <tbody>
                <tr>
                  <th>المستفيد</th>
                  <td>
                    {reviewCtx.beneficiary
                      ? `${reviewCtx.beneficiary.name} (${reviewCtx.beneficiary.relation})${reviewCtx.beneficiary.age != null ? ` — ${reviewCtx.beneficiary.age} عام` : ""}`
                      : "صاحب الحساب"}
                  </td>
                  <th>فصيلة الدم</th>
                  <td>
                    {reviewCtx.beneficiary?.bloodType ||
                      reviewCtx.patient?.bloodType ||
                      "—"}
                  </td>
                </tr>
                <tr>
                  <th>الأمراض المزمنة</th>
                  <td>
                    {reviewCtx.beneficiary?.chronicDiseases ||
                      reviewCtx.patient?.chronicDiseases ||
                      "—"}
                  </td>
                  <th>الحساسية</th>
                  <td>
                    {reviewCtx.beneficiary?.allergies ||
                      reviewCtx.patient?.allergies ||
                      "—"}
                  </td>
                </tr>
                <tr>
                  <th>الأدوية الحالية</th>
                  <td colSpan="3">
                    {reviewCtx.beneficiary?.currentMedications ||
                      reviewCtx.patient?.currentMedications ||
                      "—"}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {reviewCtx.order && (
            <div className="notice notice-info mb-3">
              طلب حجز: {reviewCtx.order.planSnapshot?.name} · موعد{" "}
              {reviewCtx.order.slotId
                ? `${fmtDate(reviewCtx.order.slotId.date)} ${reviewCtx.order.slotId.time}`
                : "—"}{" "}
              · المعمل {reviewCtx.order.laboratoryId?.name}
            </div>
          )}
          <div className="note-item mb-3">
            <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
              <b>النتيجة الحالية (رفع المعمل)</b>
              <button
                className="btn btn-sm btn-outline-primary"
                onClick={() => openFile(reviewCtx.result._id)}
              >
                عرض التقرير PDF الأصلي
              </button>
            </div>
            {reviewCtx.result.critical && (
              <span className="role-chip">صنفها المعمل كحرجة</span>
            )}
            <TestValuesTable values={reviewCtx.result.testValues || []} />
          </div>
          {!!(reviewCtx.previousResults || []).length && (
            <>
              <h6>النتائج السابقة للمستفيد نفسه</h6>
              <div className="table-responsive mb-3">
                <table className="table table-sm">
                  <thead>
                    <tr>
                      <th>التحليل</th>
                      <th>التاريخ</th>
                      <th>المعمل</th>
                      <th>الملف</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reviewCtx.previousResults.map((r) => (
                      <tr key={r._id}>
                        <td>{r.testName}</td>
                        <td>{fmtDate(r.createdAt)}</td>
                        <td>{r.laboratoryId?.name}</td>
                        <td>
                          <button
                            className="btn btn-sm btn-outline-primary"
                            onClick={() => openFile(r._id)}
                          >
                            PDF
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <h6>مقارنة القيم عبر الزمن (نفس الفحص والوحدة)</h6>
              <TestValuesTimeline
                results={reviewCtx.previousResults.concat([reviewCtx.result])}
              />
            </>
          )}
          {reviewCtx.previousSent && (
            <div className="notice mb-3">
              <b>
                مراجعة سابقة معتمدة (إصدار {reviewCtx.previousSent.version}):
              </b>{" "}
              {reviewCtx.previousSent.note}
            </div>
          )}
          <form onSubmit={saveDraft}>
            <div className="row g-3">
              <div className="col-12">
                <label className="form-label">الملاحظات الطبية</label>
                <textarea
                  aria-label="الملاحظات الطبية"
                  className="form-control"
                  rows="3"
                  required
                  value={reviewForm.note}
                  onChange={(e) =>
                    setReviewForm({ ...reviewForm, note: e.target.value })
                  }
                  placeholder="تقييمك للنتيجة والتاريخ الصحي"
                />
              </div>
              <div className="col-md-6">
                <label className="form-label">التوصيات</label>
                <textarea
                  aria-label="التوصيات"
                  className="form-control"
                  rows="2"
                  value={reviewForm.recommendations}
                  onChange={(e) =>
                    setReviewForm({
                      ...reviewForm,
                      recommendations: e.target.value,
                    })
                  }
                />
              </div>
              <div className="col-md-6">
                <label className="form-label">خطة المتابعة</label>
                <textarea
                  aria-label="خطة المتابعة"
                  className="form-control"
                  rows="2"
                  value={reviewForm.followUpPlan}
                  onChange={(e) =>
                    setReviewForm({
                      ...reviewForm,
                      followUpPlan: e.target.value,
                    })
                  }
                />
              </div>
              <div className="col-md-4">
                <label className="form-label">موعد المتابعة (اختياري)</label>
                <input
                  aria-label="موعد المتابعة (اختياري)"
                  className="form-control"
                  type="date"
                  value={reviewForm.followUpDate}
                  onChange={(e) =>
                    setReviewForm({
                      ...reviewForm,
                      followUpDate: e.target.value,
                    })
                  }
                />
              </div>
              <div className="col-12 d-flex gap-2 flex-wrap">
                <button className="btn btn-outline-primary">
                  حفظ مسودة (لا تصل للعميل)
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={sendReview}
                >
                  <Send size={14} /> اعتماد وإرسال للعميل
                </button>
                <button
                  type="button"
                  className="btn btn-outline-secondary"
                  onClick={() => requestReupload(reviewCtx.result)}
                >
                  طلب توضيح/إعادة رفع من المعمل
                </button>
              </div>
            </div>
          </form>
          {draftInfo && (
            <div className="notice notice-success mt-3">{draftInfo}</div>
          )}
          <p className="text-muted small mt-3">
            لا يمكنك تعديل ملف المعمل الأصلي — الطلبات تمر عبر مسار التصحيح
            الموثق. تصنيف المعمل للنتيجة الحرجة ليس تشخيصًا، والمسؤولية الطبية عن
            المراجعة على الطبيب المرخص.
          </p>
        </Panel>
      )}
      <Panel title="قائمة الحالات">
        <div className="row g-2 mb-3">
          <div className="col-md-8">
            <input
              aria-label="بحث باسم المريض"
              className="form-control"
              placeholder="بحث باسم المريض"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="col-md-4">
            <select
              aria-label="تصفية الحالات"
              className="form-select"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">كل الحالات</option>
              <option value="new">جديدة</option>
              <option value="urgent">عاجلة</option>
              <option value="follow">قيد المتابعة</option>
            </select>
          </div>
        </div>
        <div className="table-responsive">
          <table className="table">
            <thead>
              <tr>
                <th>المريض</th>
                <th>الحالة</th>
                <th>عدد النتائج</th>
                <th>بانتظار مراجعتي</th>
                <th>متابعات قادمة</th>
                <th>آخر نتيجة</th>
                <th>الملف</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p._id}>
                  <td>{p.name}</td>
                  <td>
                    <select
                      aria-label="حالة المتابعة"
                      className="form-select form-select-sm"
                      value={
                        p.caseStatus ||
                        (p.hasCritical
                          ? "urgent"
                          : p.resultCount
                            ? "followup"
                            : "new")
                      }
                      onChange={async (e) => {
                        const status = e.target.value;
                        try {
                          await api.patch(`/doctor/patients/${p._id}/status`, {
                            status,
                          });
                          setPatients((a) =>
                            a.map((x) =>
                              x._id === p._id
                                ? { ...x, caseStatus: status }
                                : x,
                            ),
                          );
                        } catch (ex) {
                          setErr(
                            ex.response?.data?.message || "تعذر تحديث الحالة",
                          );
                        }
                      }}
                    >
                      <option value="new">جديدة</option>
                      <option value="urgent">عاجلة</option>
                      <option value="review">تحتاج مراجعة</option>
                      <option value="followup">قيد المتابعة</option>
                      <option value="completed">مكتملة</option>
                    </select>
                  </td>
                  <td>{p.resultCount || 0}</td>
                  <td>{p.pendingReviews || 0}</td>
                  <td>{p.upcomingFollowUps || 0}</td>
                  <td>{fmt(p.latestResultAt)}</td>
                  <td>
                    <button
                      className="btn btn-sm btn-outline-primary"
                      onClick={() => open(p)}
                    >
                      فتح الملف
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!filtered.length && <Empty />}
      </Panel>
      {selected && (
        <Panel
          title={`الملف الزمني: ${selected.name}`}
          extra={
            <button
              className="btn btn-sm btn-light"
              onClick={() => {
                setSelected(null);
                setDetails(null);
              }}
            >
              إغلاق
            </button>
          }
        >
          {!details ? (
            <Loading />
          ) : (
            <>
              <h6>بيانات المريض والمعلومات الصحية</h6>
              <div className="table-responsive mb-3">
                <table className="table table-sm">
                  <tbody>
                    <tr>
                      <th>الهاتف</th>
                      <td>{details.patient?.phone || "—"}</td>
                      <th>العمر</th>
                      <td>{details.patient?.age || "—"}</td>
                    </tr>
                    <tr>
                      <th>فصيلة الدم</th>
                      <td>{details.patient?.bloodType || "—"}</td>
                      <th>حالة المتابعة</th>
                      <td>
                        {{
                          new: "جديدة",
                          urgent: "عاجلة",
                          review: "تحتاج مراجعة",
                          followup: "قيد المتابعة",
                          completed: "مكتملة",
                        }[details.patient?.caseStatus] || "—"}
                      </td>
                    </tr>
                    <tr>
                      <th>الأمراض المزمنة</th>
                      <td>{details.patient?.chronicDiseases || "—"}</td>
                      <th>الحساسية</th>
                      <td>{details.patient?.allergies || "—"}</td>
                    </tr>
                    <tr>
                      <th>الأدوية الحالية</th>
                      <td colSpan="3">
                        {details.patient?.currentMedications || "—"}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {!!(details.beneficiaries || []).length && (
                <>
                  <h6>مستفيدو الأسرة (ملفات صحية مستقلة)</h6>
                  <div className="table-responsive mb-3">
                    <table className="table table-sm">
                      <thead>
                        <tr>
                          <th>المستفيد</th>
                          <th>الصلة</th>
                          <th>العمر</th>
                          <th>فصيلة الدم</th>
                          <th>الأمراض المزمنة</th>
                        </tr>
                      </thead>
                      <tbody>
                        {details.beneficiaries.map((b) => (
                          <tr key={b._id}>
                            <td>{b.name}</td>
                            <td>
                              {
                                {
                                  father: "الأب",
                                  mother: "الأم",
                                  son: "ابن",
                                  daughter: "ابنة",
                                  husband: "الزوج",
                                  wife: "الزوجة",
                                  other: "أخرى",
                                }[b.relation]
                              }
                            </td>
                            <td>{b.age ?? "—"}</td>
                            <td>{b.bloodType || "—"}</td>
                            <td>{b.chronicDiseases || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              <h6>التقارير</h6>
              {(details.results || []).map((r) => (
                <div className="note-item" key={r._id}>
                  <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
                    <b>{r.testName}</b> · {fmt(r.createdAt)}{" "}
                    <div className="d-flex gap-1 flex-wrap">
                      <span className="role-chip">
                        {r.critical ? "حرجة حسب المعمل" : "عادية"}
                      </span>
                      <span className="role-chip">
                        {correctionLabels[r.status] || ""}
                      </span>
                      <span className="role-chip">
                        {reviewStatusLabels[r.reviewStatus] || ""}
                      </span>
                      <button
                        className="btn btn-sm btn-outline-primary"
                        onClick={() => openFile(r._id)}
                      >
                        عرض التقرير PDF
                      </button>
                    </div>
                  </div>
                  <p>{r.notes || "لا توجد ملاحظات"}</p>
                  <TestValuesTable values={r.testValues || []} />
                </div>
              ))}
              <h6 className="mt-3">تغير القيم عبر الزمن</h6>
              <TestValuesTimeline results={details.results || []} />
              <h6 className="mt-3">ملاحظات المتابعة</h6>
              {(details.notes || []).map((n) => (
                <div className="note-item" key={n._id}>
                  {n.note}
                  <small>{fmt(n.createdAt)}</small>
                </div>
              ))}
              <p className="text-muted mt-3">
                القيم المعروضة مدخلة من المعمل وليست مستخرجة آليًا من ملف PDF.
                راجع التقرير الأصلي قبل اتخاذ أي قرار طبي.
              </p>
            </>
          )}
        </Panel>
      )}
    </>
  );
}

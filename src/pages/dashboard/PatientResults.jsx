import { useState, useEffect } from "react";
import api, { openReportFile } from "../../api";
import { PageTitle, Notice, Empty } from "../../components/UI";
import { FileText, ClipboardCheck } from "lucide-react";
import { TestValuesTable } from "../../components/TestValuesPanel";

const correctionStatusLabels = {
  available: "متاحة",
  correction_requested: "قيد مراجعة المعمل",
  resolved: "تمت معالجة التصحيح",
  rejected: "تم إغلاق الطلب",
};

export function PatientResults() {
  const [results, setResults] = useState([]);
  const [benFilter, setBenFilter] = useState("");
  const [beneficiaries, setBeneficiaries] = useState([]);
  const [error, setError] = useState("");
  const [correction, setCorrection] = useState(null);
  const [info, setInfo] = useState("");
  useEffect(() => {
    api
      .get("/patients/results")
      .then((r) => setResults(r.data.results))
      .catch((e) => setError(e.response?.data?.message));
    api
      .get("/patients/beneficiaries")
      .then((r) => setBeneficiaries(r.data.beneficiaries || []))
      .catch(() => {});
  }, []);
  const load = () =>
    api
      .get(`/patients/results${benFilter ? `?beneficiaryId=${benFilter}` : ""}`)
      .then((r) => setResults(r.data.results))
      .catch(() => {});
  useEffect(() => {
    load();
  }, [benFilter]);
  const requestCorrection = async (e, r) => {
    e.preventDefault();
    const note = e.target.note.value;
    try {
      await api.post(`/patients/results/${r._id}/correction`, { note });
      setInfo(
        "تم إرسال طلب التصحيح إلى المعمل وستصلك نتيجة معالجته في الإشعارات",
      );
      setCorrection(null);
    } catch (ex) {
      setError(ex.response?.data?.message || "تعذر إرسال الطلب");
    }
  };
  const benName = (r) =>
    beneficiaries.find((b) => b._id === r.beneficiaryId)?.name ||
    (r.beneficiaryId ? "مستفيد" : "أنا");
  return (
    <>
      <PageTitle
        title="نتائج التحاليل"
        description="التقارير التي رفعها المعمل — لكل مستفيد نتائجه ومراجعاته الطبية المنفصلة."
      />
      <Notice message={error} type="error" />
      <Notice message={info} type="success" />
      <div className="panel mb-4">
        <div className="row g-2">
          <div className="col-md-6">
            <label className="form-label">تصفية بالمستفيد</label>
            <select
              aria-label="تصفية بالمستفيد"
              className="form-select"
              value={benFilter}
              onChange={(e) => setBenFilter(e.target.value)}
            >
              <option value="">كل المستفيدين</option>
              {beneficiaries.map((b) => (
                <option key={b._id} value={b._id}>
                  {b._id === "self" ? "أنا" : b.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
      <div className="row g-3">
        {results.map((r) => (
          <div className="col-md-6" key={r._id}>
            <div className="result-card">
              <div className="result-icon">
                <FileText />
              </div>
              <div className="flex-grow-1">
                <h5>{r.testName}</h5>
                <div className="mb-1">
                  <span className="role-chip">المستفيد: {benName(r)}</span>
                </div>
                {r.critical && (
                  <div className="notice notice-error mt-2">
                    <b>تنبيه: المعمل صنّف هذه النتيجة كحرجة.</b> إذا كانت هناك
                    أعراض طارئة اتصل بالإسعاف 123 ولا تعتمد على المنصة وحدها.
                  </div>
                )}
                <p>
                  <span className="role-chip">
                    ✓ تقرير رسمي مرفوع من المعمل
                  </span>{" "}
                  المعمل: {r.laboratoryId?.name || "المعمل المسجل"}
                </p>
                <small>{new Date(r.createdAt).toLocaleString("ar-EG")}</small>
                {r.notes && <p className="mt-2">{r.notes}</p>}
                <div className="mt-2">
                  <span className="role-chip">
                    {correctionStatusLabels[r.status] || "متاحة"}
                  </span>
                  {r.status === "correction_requested" && r.correctionNote && (
                    <small className="text-muted d-block mt-1">
                      سبب طلبك: {r.correctionNote}
                    </small>
                  )}
                </div>
                {r.correctionResponse && (
                  <div className="notice notice-info mt-2">
                    <b>رد المعمل على طلب التصحيح:</b> {r.correctionResponse}
                  </div>
                )}
                {r.review ? (
                  <div className="notice notice-info mt-3">
                    <b>
                      <ClipboardCheck size={15} /> المراجعة الطبية المعتمدة{" "}
                      {r.review.version > 1
                        ? `(إصدار ${r.review.version})`
                        : ""}{" "}
                      — {r.review.doctor?.name}
                      {r.review.doctor?.specialty
                        ? ` (${r.review.doctor.specialty})`
                        : ""}
                    </b>
                    <p className="mb-1">{r.review.note}</p>
                    {r.review.recommendations && (
                      <p className="mb-1">
                        <b>التوصيات:</b> {r.review.recommendations}
                      </p>
                    )}
                    {r.review.followUpPlan && (
                      <p className="mb-1">
                        <b>خطة المتابعة:</b> {r.review.followUpPlan}
                      </p>
                    )}
                    {r.review.followUpDate && (
                      <small>
                        موعد المتابعة:{" "}
                        {new Date(r.review.followUpDate).toLocaleDateString(
                          "ar-EG",
                        )}
                      </small>
                    )}
                  </div>
                ) : (
                  <div className="notice mt-3">
                    <b>المراجعة الطبية:</b>{" "}
                    {r.reviewStatus === "pending_review"
                      ? "هذه النتيجة بانتظار مراجعة الطبيب المسؤول."
                      : r.reviewStatus === "under_review"
                        ? "الطبيب يراجع هذه النتيجة حاليًا."
                        : r.reviewStatus === "reopened_for_correction"
                          ? "أُعيد فتح المراجعة لوجود تصحيح قيد المعالجة."
                          : "لم تُعتمد مراجعة طبية لهذه النتيجة بعد."}
                  </div>
                )}
                <TestValuesTable values={r.testValues || []} />
              </div>
              <div className="d-flex gap-2 flex-wrap">
                <button
                  className="btn btn-outline-primary btn-sm"
                  onClick={() =>
                    openReportFile(r._id).catch(() =>
                      setError("تعذر تنزيل التقرير"),
                    )
                  }
                >
                  عرض التقرير / تنزيله
                </button>
                <button
                  className="btn btn-outline-secondary btn-sm"
                  disabled={r.status !== "available"}
                  onClick={() =>
                    setCorrection(correction === r._id ? null : r._id)
                  }
                >
                  طلب تصحيح
                </button>
              </div>
              {correction === r._id && (
                <form
                  className="mt-3"
                  onSubmit={(e) => requestCorrection(e, r)}
                >
                  <textarea
                    aria-label="اكتب سبب طلب التصحيح"
                    name="note"
                    className="form-control mb-2"
                    required
                    placeholder="اكتب سبب طلب التصحيح"
                  />
                  <button className="btn btn-sm btn-primary">
                    إرسال الطلب
                  </button>
                </form>
              )}
            </div>
          </div>
        ))}
      </div>
      {!results.length && (
        <div className="panel">
          <Empty text="لا توجد نتائج مرفوعة على حسابك حتى الآن" />
        </div>
      )}
    </>
  );
}

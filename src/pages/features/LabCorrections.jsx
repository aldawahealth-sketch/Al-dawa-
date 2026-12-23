import { useState, useEffect } from "react";
import api from "../../api";
import { PageTitle, Notice, Empty } from "../../components/UI";
import { Panel, fmt, correctionLabels } from "./shared";

export function LabCorrections() {
  const [items, setItems] = useState([]),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(""),
    [msg, setMsg] = useState("");
  const load = () =>
    api
      .get("/lab/corrections")
      .then((r) => setItems(r.data.results || []))
      .catch((e) => setErr(e.response?.data?.message || "تعذر تحميل الطلبات"));
  useEffect(() => {
    load();
  }, []);
  const resolve = async (id, action) => {
    const card = document.getElementById(`corr-${id}`);
    const note = card?.querySelector('textarea[name="note"]')?.value || "";
    const fileInput = card?.querySelector('input[name="report"]');
    const file = fileInput?.files?.[0];
    if (action === "rejected" && !note.trim())
      return setErr("اكتب سبب إغلاق الطلب");
    setBusy(id);
    setErr("");
    setMsg("");
    try {
      const fd = new FormData();
      fd.append("action", action);
      fd.append("note", note);
      if (action === "resolved" && file) fd.append("report", file);
      const r = await api.patch(`/lab/results/${id}/correction`, fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setMsg(r.data.message || "تم تحديث الطلب");
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر تحديث الطلب");
    } finally {
      setBusy("");
    }
  };
  const pending = items.filter((r) => r.status === "correction_requested");
  const closed = items.filter((r) => r.status !== "correction_requested");
  return (
    <>
      <PageTitle
        title="طلبات تصحيح النتائج"
        description="راجع طلبات المرضى والأطباء، اكتب ردك، وارفع نسخة مصححة عند الحاجة — النتيجة تعود بعدها بانتظار المراجعة الطبية."
      />
      <Notice message={err} type="error" />
      <Notice message={msg} type="success" />
      <Panel title={`طلبات معلقة (${pending.length})`}>
        {pending.length ? (
          pending.map((r) => (
            <div className="note-item" key={r._id} id={`corr-${r._id}`}>
              <b>
                {r.patientId?.name} — {r.testName}
              </b>
              <p>سبب الطلب: {r.correctionNote}</p>
              <small>تاريخ التقرير: {fmt(r.createdAt)}</small>
              <div className="row g-2 mt-2">
                <div className="col-md-6">
                  <label className="form-label small">
                    رد المعمل (يصل للمريض)
                  </label>
                  <textarea
                    aria-label="رد المعمل (يصل للمريض)"
                    className="form-control"
                    name="note"
                    rows="2"
                    placeholder="اكتب ردك على طلب التصحيح"
                  />
                </div>
                <div className="col-md-6">
                  <label className="form-label small">
                    نسخة مصححة من التقرير (اختياري — PDF)
                  </label>
                  <input
                    aria-label="نسخة مصححة من التقرير (اختياري — PDF)"
                    className="form-control"
                    name="report"
                    type="file"
                    accept=".pdf,application/pdf"
                  />
                </div>
              </div>
              <div className="d-flex gap-2 mt-2">
                <button
                  disabled={busy === r._id}
                  className="btn btn-sm btn-primary"
                  onClick={() => resolve(r._id, "resolved")}
                >
                  قبول التصحيح
                </button>
                <button
                  disabled={busy === r._id}
                  className="btn btn-sm btn-outline-secondary"
                  onClick={() => resolve(r._id, "rejected")}
                >
                  إغلاق الطلب
                </button>
              </div>
            </div>
          ))
        ) : (
          <Empty text="لا توجد طلبات تصحيح معلقة" />
        )}
      </Panel>
      <Panel title={`طلبات معالجة سابقًا (${closed.length})`}>
        {closed.length ? (
          closed.map((r) => (
            <div className="note-item" key={r._id}>
              <div className="d-flex justify-content-between">
                <b>
                  {r.patientId?.name} — {r.testName}
                </b>
                <span className="role-chip">
                  {correctionLabels[r.status] || r.status}
                </span>
              </div>
              <p className="mb-1">سبب الطلب: {r.correctionNote}</p>
              <p className="mb-1">رد المعمل: {r.correctionResponse || "—"}</p>
              <small>{fmt(r.updatedAt)}</small>
            </div>
          ))
        ) : (
          <Empty text="لا توجد طلبات معالجة سابقًا" />
        )}
      </Panel>
    </>
  );
}

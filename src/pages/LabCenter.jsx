import { useEffect, useState } from "react";
import { Package, ClipboardList, Pencil } from "lucide-react";
import api from "../api";
import { PageTitle, Loading, Empty, Notice } from "../components/UI";

const fmt = (d) => (d ? new Date(d).toLocaleString("ar-EG") : "—");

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

export default function LabCenter() {
  const [tab, setTab] = useState("plans");
  const [plans, setPlans] = useState([]);
  const [logs, setLogs] = useState([]);
  const [logPage, setLogPage] = useState(1);
  const [logPages, setLogPages] = useState(1);
  const [form, setForm] = useState({
    name: "",
    description: "",
    price: 0,
    durationDays: 30,
    analyses: "",
    features: "",
    labCost: 0,
    doctorFee: 0,
    validUntil: "",
  });
  const [editing, setEditing] = useState(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [loaded, setLoaded] = useState(false);

  const load = () => {
    setErr("");
    if (tab === "plans")
      api
        .get("/lab/plans")
        .then((r) => setPlans(r.data.plans || []))
        .catch((e) => setErr(e.response?.data?.message || "تعذر تحميل الباقات"))
        .finally(() => setLoaded(true));
    if (tab === "audit")
      api
        .get(`/lab/audit?page=${logPage}&limit=30`)
        .then((r) => {
          setLogs(r.data.logs || []);
          setLogPages(r.data.pagination?.pages || 1);
        })
        .catch((e) => setErr(e.response?.data?.message || "تعذر تحميل السجل"))
        .finally(() => setLoaded(true));
  };
  useEffect(() => {
    load();
  }, [tab, logPage]);

  const save = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    const payload = {
      ...form,
      price: Number(form.price) || 0,
      durationDays: Number(form.durationDays) || 30,
      labCost: Number(form.labCost) || 0,
      doctorFee: Number(form.doctorFee) || 0,
      analyses: form.analyses
        .split("\n")
        .map((x) => x.trim())
        .filter(Boolean),
      features: form.features
        .split("\n")
        .map((x) => x.trim())
        .filter(Boolean),
      validUntil: form.validUntil || null,
    };
    try {
      const r = editing
        ? await api.patch(`/lab/plans/${editing._id}`, payload)
        : await api.post("/lab/plans", payload);
      setMsg(r.data.message || "تم الحفظ");
      setEditing(null);
      setForm({
        name: "",
        description: "",
        price: 0,
        durationDays: 30,
        analyses: "",
        features: "",
        labCost: 0,
        doctorFee: 0,
        validUntil: "",
      });
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر حفظ الباقة");
    }
  };
  const startEdit = (p) => {
    setEditing(p);
    setForm({
      name: p.name,
      description: p.description || "",
      price: p.price ?? 0,
      durationDays: p.durationDays ?? 30,
      analyses: (p.analyses || []).join("\n"),
      features: (p.features || []).join("\n"),
      labCost: p.labCost ?? 0,
      doctorFee: p.doctorFee ?? 0,
      validUntil: p.validUntil ? String(p.validUntil).slice(0, 10) : "",
    });
  };
  const toggle = async (p) => {
    try {
      await api.patch(`/lab/plans/${p._id}`, { active: !p.active });
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر التحديث");
    }
  };

  return (
    <>
      <PageTitle
        title="مركز المعمل"
        description="إدارة باقات معملك وسجل نشاطك التشغيلي."
      />
      <Notice message={err} type="error" />
      <Notice message={msg} type="success" />
      <div className="d-flex flex-wrap gap-2 mb-3">
        <button
          className={`btn btn-sm ${tab === "plans" ? "btn-primary" : "btn-outline-primary"}`}
          onClick={() => setTab("plans")}
        >
          <Package size={15} /> باقات المعمل
        </button>
        <button
          className={`btn btn-sm ${tab === "audit" ? "btn-primary" : "btn-outline-primary"}`}
          onClick={() => setTab("audit")}
        >
          <ClipboardList size={15} /> سجل النشاط
        </button>
      </div>
      {tab === "plans" && (
        <>
          <Panel title={`باقات المعمل (${plans.length})`}>
            {plans.length ? (
              plans.map((p) => (
                <div className="note-item" key={p._id}>
                  <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
                    <b>
                      {p.name}{" "}
                      {!p.active && <span className="role-chip">موقوفة</span>}
                    </b>
                  </div>
                  — {p.price} جنيه للعميل · مدة {p.durationDays} يوم
                  {p.validUntil && (
                    <small className="d-block text-muted">
                      صالحة حتى:{" "}
                      {new Date(p.validUntil).toLocaleDateString("ar-EG")}
                    </small>
                  )}
                  {!!(p.analyses || []).length && (
                    <ul className="small text-muted mb-0 ps-3">
                      {p.analyses.map((a, i) => (
                        <li key={i}>{a}</li>
                      ))}
                    </ul>
                  )}
                  <p className="small mb-0">{p.description}</p>
                </div>
              ))
            ) : (
              <Empty text="لا توجد باقات لمعملك بعد" />
            )}
          </Panel>
        </>
      )}
      {tab === "audit" && (
        <Panel title="سجل نشاط المعمل">
          {logs.length ? (
            logs.map((l) => (
              <div className="note-item" key={l._id}>
                <b>{l.action}</b>
                <p className="mb-1">{l.details}</p>
                <small className="text-muted">
                  {fmt(l.createdAt)} · {l.entityType}
                </small>
              </div>
            ))
          ) : (
            <Empty text="لا توجد أنشطة مسجلة بعد" />
          )}
          <div className="d-flex align-items-center justify-content-between mt-3">
            <button
              className="btn btn-outline-primary btn-sm"
              disabled={logPage <= 1}
              onClick={() => setLogPage((p) => p - 1)}
            >
              السابق
            </button>
            <span>
              صفحة {logPage} من {logPages}
            </span>
            <button
              className="btn btn-outline-primary btn-sm"
              disabled={logPage >= logPages}
              onClick={() => setLogPage((p) => p + 1)}
            >
              التالي
            </button>
          </div>
        </Panel>
      )}
    </>
  );
}

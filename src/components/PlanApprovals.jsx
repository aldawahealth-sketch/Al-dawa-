import { useEffect, useState } from "react";
import api from "../api";

export default function PlanApprovals() {
  const [plans, setPlans] = useState([]), [msg, setMsg] = useState(""), [notes, setNotes] = useState({});
  const load = () => api.get("/doctor/plans").then((r) => setPlans(r.data.plans || [])).catch(() => setMsg("تعذر تحميل الباقات"));
  useEffect(() => { load(); }, []);
  const decide = (id, decision) =>
    api.patch(`/doctor/plans/${id}/review`, { decision, note: notes[id] })
      .then((r) => { setMsg(r.data.message); load(); })
      .catch((e) => setMsg(e.response?.data?.message || "تعذر تنفيذ القرار"));
  if (!plans.length && !msg) return null;
  return (
    <section className="card p-3 mb-3">
      <h5>باقات بانتظار اعتمادك</h5>
      {msg && <div className="alert alert-info">{msg}</div>}
      {plans.map((p) => (
        <div key={p._id} className="border-top py-2">
          <strong>{p.name}</strong> — {p.price} ج
          <div>{(p.analyses || []).join("، ")}</div>
          <input className="form-control my-2" placeholder="سبب طلب التغيير" onChange={(e) => setNotes({ ...notes, [p._id]: e.target.value })} />
          <button className="btn btn-sm btn-primary ms-2" onClick={() => decide(p._id, "approve")}>موافقة</button>
          <button className="btn btn-sm btn-outline-danger" onClick={() => decide(p._id, "changes")}>طلب تغيير</button>
        </div>
      ))}
    </section>
  );
}

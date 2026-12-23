import { Activity } from "lucide-react";

export const fmt = (d) => (d ? new Date(d).toLocaleString("ar-EG") : "—");

export const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString("ar-EG") : "—";

export function Panel({ title, children, extra }) {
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

export function Stat({ label, value, icon: Icon = Activity }) {
  return (
    <div className="col-md-3 col-6">
      <div className="stat-card h-100">
        <span>
          <Icon />
        </span>
        <div>
          <small>{label}</small>
          <h3>{value}</h3>
        </div>
      </div>
    </div>
  );
}

export const correctionLabels = {
  correction_requested: "قيد مراجعة المعمل",
  resolved: "تمت معالجة التصحيح",
  rejected: "أُغلق الطلب",
  available: "متاحة",
};

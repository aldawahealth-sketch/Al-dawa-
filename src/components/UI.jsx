import { AlertCircle, CheckCircle2, LoaderCircle } from "lucide-react";
export function PageTitle({ eyebrow, title, description, action }) {
  return (
    <div className="page-title">
      <div>
        <span className="eyebrow">{eyebrow || "مساحة العمل"}</span>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  );
}
export function Notice({ message, type = "info" }) {
  if (!message) return null;
  const Icon = type === "success" ? CheckCircle2 : AlertCircle;
  return (
    <div className={`notice notice-${type}`}>
      <Icon size={18} />
      {message}
    </div>
  );
}
export function Loading() {
  return (
    <div className="loading">
      <LoaderCircle className="spin" /> جاري تحميل البيانات
    </div>
  );
}
export function Empty({ text = "لا توجد بيانات حتى الآن" }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <AlertCircle />
      </div>
      {text}
    </div>
  );
}

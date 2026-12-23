import { useAuth } from "../../context/AuthContext";
import { useState, useEffect } from "react";
import api from "../../api";
import { Notice, Loading, PageTitle, Empty } from "../../components/UI";
import {
  Users,
  Stethoscope,
  FlaskConical,
  FileText,
  ClipboardCheck,
  AlertTriangle,
  Bell,
  UserPlus,
  UploadCloud,
  Package,
  ArrowUpLeft,
} from "lucide-react";
import { Link } from "react-router-dom";

const caseStatusLabels = {
  new: "جديدة",
  urgent: "عاجلة",
  review: "تحتاج مراجعة",
  followup: "قيد المتابعة",
  completed: "مكتملة",
};

export function DashboardHome() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [extra, setExtra] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    const path =
      user.role === "admin"
        ? "/admin/overview"
        : user.role === "doctor"
          ? "/doctor/patients"
          : user.role === "laboratory"
            ? "/lab/results"
            : "/patients/results";
    api
      .get(path)
      .then((r) => setData(r.data))
      .catch((e) => setErr(e.response?.data?.message || "تعذر تحميل البيانات"));
    // بيانات إضافية للعميل: الملاحظات والإشعارات وحالة المتابعة
    if (user.role === "patient") {
      Promise.all([
        api.get("/patients/notes"),
        api.get("/notifications"),
        api.get("/patients/me"),
      ])
        .then(([n, t, m]) =>
          setExtra({
            notes: n.data.notes || [],
            notifications: t.data.notifications || [],
            me: m.data.profile,
          }),
        )
        .catch(() => {});
    }
  }, [user]);
  if (err) return <Notice message={err} type="error" />;
  if (!data) return <Loading />;
  const isAdmin = user.role === "admin";
  const cards = isAdmin
    ? [
        ["المرضى", data.patients, Users],
        ["الأطباء", data.doctors, Stethoscope],
        ["المعامل", data.laboratories, FlaskConical],
      ]
    : user.role === "doctor"
      ? [["المرضى المسندون إليك", data.patients?.length || 0, Users]]
      : user.role === "laboratory"
        ? [
            ["نتائج اليوم", data.todayCount || 0, FileText],
            ["طلبات التصحيح المعلقة", data.pendingCount || 0, ClipboardCheck],
            ["نتائج حرجة", data.criticalCount || 0, ClipboardCheck],
          ]
        : [["نتائج التحاليل", data.results?.length || 0, FileText]];
  const patientCards =
    user.role === "patient"
      ? [
          ["نتائج التحاليل", data.results?.length || 0, FileText],
          [
            "تقارير حرجة",
            (data.results || []).filter((r) => r.critical).length,
            AlertTriangle,
          ],
          ["ملاحظات الطبيب", extra?.notes?.length || 0, ClipboardCheck],
          [
            "إشعارات غير مقروءة",
            (extra?.notifications || []).filter((n) => !n.readAt).length,
            Bell,
          ],
        ]
      : cards;
  return (
    <>
      <PageTitle
        eyebrow="لوحة التحكم"
        title="نظرة عامة"
        description="ملخص سريع لمساحة العمل الخاصة بك."
      />
      <div className="row g-3 mb-4">
        {(isAdmin ? cards : user.role === "patient" ? patientCards : cards).map(
          ([t, n, I]) => (
            <div
              className={
                user.role === "patient" ? "col-md-3 col-6" : "col-md-4"
              }
              key={t}
            >
              <div className="stat-card">
                <span>
                  <I />
                </span>
                <div>
                  <small>{t}</small>
                  <h3>{n}</h3>
                </div>
              </div>
            </div>
          ),
        )}
      </div>
      {isAdmin && (
        <div className="row g-3 mb-4">
          <div className="col-md-4">
            <div className="stat-card">
              <span>
                <FileText />
              </span>
              <div>
                <small>إجمالي النتائج</small>
                <h3>{data.totalResults || 0}</h3>
              </div>
            </div>
          </div>
          <div className="col-md-4">
            <div className="stat-card">
              <span>
                <ClipboardCheck />
              </span>
              <div>
                <small>نتائج حرجة</small>
                <h3>{data.criticalResults || 0}</h3>
              </div>
            </div>
          </div>
          <div className="col-md-4">
            <div className="stat-card">
              <span>
                <Users />
              </span>
              <div>
                <small>نسبة فتح المرضى للتقارير</small>
                <h3>{data.openedRate || 0}%</h3>
              </div>
            </div>
          </div>
          <div className="col-12">
            <div className="panel">
              <h5>مؤشرات المعمل</h5>
              <p className="text-muted mb-1">
                عدد التقارير المرفوعة حسب حساب المعمل
              </p>
              {(data.labStats || []).map((x) => (
                <span className="role-chip me-2" key={x._id}>
                  معمل: {x.count} تقرير
                </span>
              ))}
              {!data.labStats?.length && (
                <Empty text="لا توجد تقارير مسجلة بعد" />
              )}
            </div>
          </div>
        </div>
      )}
      {user.role === "patient" && (
        <div className="panel mb-4">
          <h5>حالة المتابعة</h5>
          <p className="mb-1">
            حالتك الحالية:{" "}
            <span className="role-chip">
              {caseStatusLabels[extra?.me?.caseStatus || "new"]}
            </span>
          </p>
          <p className="mb-0 text-muted">
            الطبيب المسؤول عن متابعتك:{" "}
            {extra?.me?.doctorId?.name || "لم يتم تعيين طبيب لك بعد"}
          </p>
        </div>
      )}
      <div className="panel">
        <h5>اختصارات سريعة</h5>
        <div className="quick-grid">
          {(user.role === "admin"
            ? [
                ["إدارة الحسابات", "/dashboard/users", UserPlus],
                ["توزيع المرضى", "/dashboard/assign", ClipboardCheck],
              ]
            : user.role === "doctor"
              ? [["عرض المرضى", "/dashboard/patients", Users]]
              : user.role === "laboratory"
                ? [
                    ["رفع نتيجة جديدة", "/dashboard/upload", UploadCloud],
                    ["طلبات الحجوزات", "/dashboard/orders", Package],
                  ]
                : [
                    ["نتائج التحاليل", "/dashboard/results", FileText],
                    ["ملفي الصحي", "/dashboard/profile", Users],
                    ["الباقات والحجوزات", "/dashboard/booking", Package],
                  ]
          ).map(([t, to, I]) => (
            <Link to={to} className="quick-link" key={to}>
              <I />
              <span>{t}</span>
              <ArrowUpLeft />
            </Link>
          ))}
        </div>
      </div>
      <div className="dashboard-tip">
        <b>تذكير مهم</b>
        <p>
          المنصة لتنظيم المعلومات والمتابعة، ولا تُعد بديلاً عن التقييم أو التشخيص
          الطبي المتخصص.
        </p>
      </div>
    </>
  );
}

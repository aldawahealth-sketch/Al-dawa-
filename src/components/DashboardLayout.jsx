import { useState, useEffect } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Activity,
  LayoutDashboard,
  Users,
  FileText,
  FlaskConical,
  UserRound,
  LogOut,
  Settings,
  ClipboardList,
  Bell,
  ShieldCheck,
  Package,
  CalendarCheck,
  HeartHandshake,
  FolderHeart,
  Wallet,
  Menu,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import api from "../api";

const links = {
  admin: [
    ["/dashboard", "نظرة عامة", LayoutDashboard],
    ["/dashboard/users", "إدارة الحسابات", Users],
    ["/dashboard/assign", "توزيع المرضى", ClipboardList],
    ["/dashboard/operations", "إدارة الشبكة", Settings],
    ["/dashboard/security", "أمان الحساب (2FA)", ShieldCheck],
    ["/dashboard/notifications", "الإشعارات", Bell],
  ],
  doctor: [
    ["/dashboard", "نظرة عامة", LayoutDashboard],
    ["/dashboard/patients", "مرضاي", Users],
    ["/dashboard/workflow", "المراجعات ومتابعة الحالات", ClipboardList],
    ["/dashboard/wallet", "الأتعاب والمحفظة", Wallet],
    ["/dashboard/notifications", "الإشعارات", Bell],
  ],
  patient: [
    ["/dashboard", "ملخص الحالة", LayoutDashboard],
    ["/dashboard/profile", "ملفي الصحي", UserRound],
    ["/dashboard/beneficiaries", "المستفيدون وأسرتي", FolderHeart],
    ["/dashboard/booking", "الباقات والحجوزات", Package],
    ["/dashboard/wallet", "محفظتي", Wallet],
    ["/dashboard/results", "نتائج التحاليل", FileText],
    ["/dashboard/notes", "متابعة الطبيب", ClipboardList],
    ["/dashboard/health-tools", "المتابعة الصحية", ShieldCheck],
    ["/dashboard/support", "الدعم والشكاوى", HeartHandshake],
    ["/dashboard/notifications", "الإشعارات", Bell],
  ],
  laboratory: [
    ["/dashboard", "نظرة عامة", LayoutDashboard],
    ["/dashboard/upload", "رفع نتيجة", FlaskConical],
    ["/dashboard/orders", "طلبات الحجوزات", CalendarCheck],
    ["/dashboard/plans", "مركز المعمل", Package],
    ["/dashboard/wallet", "المستحقات المالية", Wallet],
    ["/dashboard/history", "سجل النتائج", FileText],
    ["/dashboard/corrections", "طلبات التصحيح", ClipboardList],
    ["/dashboard/notifications", "الإشعارات", Bell],
  ],
};
const roleName = {
  admin: "الأدمن",
  doctor: "الطبيب",
  patient: "المريض",
  laboratory: "المعمل",
};

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  // عدد الإشعارات غير المقروء: شارة واضحة على الكمبيوتر والموبايل، تتحدث كل دقيقة
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .get("/notifications")
        .then((r) => {
          if (alive) setUnread(r.data.unread || 0);
        })
        .catch(() => {});
    load();
    const timer = setInterval(load, 60000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [user?._id, user?.role]);
  const doLogout = () => {
    logout();
    navigate("/");
  };
  return (
    <div className="dashboard-shell">
      {/* زر قائمة الموبايل — يفتح/يغلق القائمة الجانبية على الشاشات الصغيرة */}
      <button
        className={`sidebar-toggle ${menuOpen ? "open" : ""}`}
        aria-label="القائمة"
        onClick={() => setMenuOpen((o) => !o)}
      >
        {menuOpen ? <X size={20} /> : <Menu size={20} />}
      </button>
      <aside className={`sidebar ${menuOpen ? "open" : ""}`}>
        <div className="sidebar-brand">
          <span className="brand-mark">
            <Activity />
          </span>
          <b>
            الدواء<small>AL DAWA</small>
          </b>
        </div>
        <div className="side-user">
          <div className="avatar">{user?.name?.[0] || "م"}</div>
          <div>
            <b>{user?.name}</b>
            <small>{roleName[user?.role]}</small>
          </div>
        </div>
        <div className="side-label">القائمة الرئيسية</div>
        <nav className="side-nav">
          {(links[user?.role] || []).map(([to, label, Icon]) => (
            <NavLink
              end={to === "/dashboard"}
              className="side-link"
              to={to}
              key={to}
              onClick={() => setMenuOpen(false)}
            >
              <span className="side-link-icon">
                <Icon size={18} />
                {to === "/dashboard/notifications" && unread > 0 && (
                  <b className="notif-badge">{unread > 99 ? "99+" : unread}</b>
                )}
              </span>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="side-link w-100" onClick={doLogout}>
            <LogOut size={18} />
            تسجيل الخروج
          </button>
        </div>
      </aside>
      {menuOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setMenuOpen(false)}
        ></div>
      )}
      <main className="dashboard-main">
        <header className="dash-top">
          <div>
            <span className="eyebrow">منصة الدواء الطبية</span>
            <h5>مرحباً، {user?.name}</h5>
          </div>
          <div className="d-flex align-items-center gap-3">
            <NavLink
              className="top-bell"
              to="/dashboard/notifications"
              aria-label="الإشعارات"
            >
              <Bell size={20} />
              {unread > 0 && (
                <b className="notif-badge">{unread > 99 ? "99+" : unread}</b>
              )}
            </NavLink>
            <div className="top-avatar">{user?.name?.[0]}</div>
          </div>
        </header>
        <div className="dash-content">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

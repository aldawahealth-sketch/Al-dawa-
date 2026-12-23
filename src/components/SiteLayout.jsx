import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { Activity, Menu, UserRound, LogOut } from "lucide-react";
import { useAuth } from "../context/AuthContext";
export function SiteLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <>
      <nav className="navbar navbar-expand-lg site-nav">
        <div className="container">
          <Link className="navbar-brand brand" to="/">
            <span className="brand-mark">
              <Activity size={22} />
            </span>
            <span>
              الدواء<small>AL DAWA</small>
            </span>
          </Link>
          <button
            className="navbar-toggler"
            data-bs-toggle="collapse"
            data-bs-target="#mainNav"
          >
            <Menu />
          </button>
          <div className="collapse navbar-collapse" id="mainNav">
            <div className="navbar-nav me-auto align-items-lg-center gap-lg-3">
              <NavLink className="nav-link" to="/">
                الرئيسية
              </NavLink>
              <a className="nav-link" href="/#services">
                خدماتنا
              </a>
              <a className="nav-link" href="/#packages">
                الباقات
              </a>
              <a className="nav-link" href="/#how">
                كيف نعمل؟
              </a>
              <NavLink className="nav-link" to="/about">
                عن المنصة
              </NavLink>
              <NavLink className="nav-link" to="/contact">
                تواصل معنا
              </NavLink>
              {user ? (
                <>
                  <Link className="btn btn-primary-soft" to="/dashboard">
                    <UserRound size={17} /> لوحة التحكم
                  </Link>
                  <button
                    className="btn btn-link text-decoration-none"
                    onClick={() => {
                      logout();
                      navigate("/");
                    }}
                  >
                    <LogOut size={16} /> خروج
                  </button>
                </>
              ) : (
                <>
                  <Link className="nav-link" to="/login">
                    تسجيل الدخول
                  </Link>
                  <Link className="btn btn-primary" to="/register">
                    إنشاء حساب
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      </nav>
      <Outlet />
      <WhatsAppButton />
      <footer className="footer">
        <div className="container footer-inner">
          <div className="brand text-white">
            <span className="brand-mark">
              <Activity />
            </span>
            <span>
              الدواء<small>AL DAWA</small>
            </span>
          </div>
          <p>منصة لتنظيم الكشف المبكر والمتابعة الصحية.</p>
          <div className="footer-links">
            <NavLink to="/privacy-policy">سياسة الخصوصية</NavLink>
            <NavLink to="/contact">تواصل معنا</NavLink>
          </div>
          <small>
            © {new Date().getFullYear()} AL DAWA. جميع الحقوق محفوظة.
          </small>
        </div>
      </footer>
    </>
  );
}

/* زر دعم واتساب — يظهر فقط عند ضبط رقم الدعم الرسمي في VITE_SUPPORT_WHATSAPP (بلا أي رقم وهمي) */
function WhatsAppButton() {
  const phone = import.meta.env.VITE_SUPPORT_WHATSAPP;
  if (!phone) return null;
  return (
    <a
      className="whatsapp-fab"
      href={`https://wa.me/${phone.replace(/[^0-9]/g, "")}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="دعم واتساب"
    >
      <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor">
        <path d="M17.5 14.4c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.5 0 1.47 1.07 2.9 1.22 3.1.15.2 2.1 3.2 5.1 4.49.71.31 1.27.49 1.7.63.72.23 1.37.2 1.88.12.57-.09 1.76-.72 2-1.42.25-.7.25-1.3.18-1.42-.07-.12-.27-.2-.57-.35M12.05 21.5h-.01a9.4 9.4 0 01-4.79-1.31l-.34-.2-3.56.93.95-3.47-.22-.36a9.38 9.38 0 01-1.44-5.02c0-5.18 4.22-9.4 9.42-9.4 2.51 0 4.87.98 6.64 2.75a9.34 9.34 0 012.75 6.65c0 5.18-4.22 9.4-9.4 9.4M20.5 3.5A11.8 11.8 0 0012.04 0C5.5 0 .16 5.33.16 11.9c0 2.1.55 4.14 1.6 5.95L.06 24l6.3-1.65a11.9 11.9 0 005.68 1.45h.01c6.55 0 11.89-5.33 11.89-11.9 0-3.18-1.24-6.16-3.44-8.4" />
      </svg>
    </a>
  );
}

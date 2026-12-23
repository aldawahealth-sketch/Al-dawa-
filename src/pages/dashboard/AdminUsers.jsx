import { useState, useEffect } from "react";
import api from "../../api";
import { PageTitle, Notice, Empty } from "../../components/UI";

export function AdminUsers() {
  const [users, setUsers] = useState([]),
    [search, setSearch] = useState(""),
    [roleFilter, setRoleFilter] = useState(""),
    [page, setPage] = useState(1),
    [pagination, setPagination] = useState({ pages: 1, total: 0 }),
    [form, setForm] = useState({
      name: "",
      email: "",
      password: "",
      role: "doctor",
      phone: "",
      specialty: "",
    }),
    [msg, setMsg] = useState(""),
    [err, setErr] = useState("");
  const load = () =>
    api
      .get(
        `/admin/users?search=${encodeURIComponent(search)}&role=${roleFilter}&page=${page}&limit=10`,
      )
      .then((r) => {
        setUsers(r.data.users);
        setPagination(
          r.data.pagination || { pages: 1, total: r.data.users.length },
        );
      });
  useEffect(() => {
    load();
  }, [search, roleFilter, page]);
  const submit = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      await api.post("/admin/staff", form);
      setMsg(
        "تم إنشاء الحساب بنجاح. احتفظ ببيانات الدخول وسلمها لصاحب الحساب بأمان.",
      );
      setForm({
        name: "",
        email: "",
        password: "",
        role: "doctor",
        phone: "",
        specialty: "",
      });
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر إنشاء الحساب");
    }
  };
  const toggleStatus = async (u) => {
    setMsg("");
    setErr("");
    try {
      const r = await api.patch(`/admin/users/${u._id}/status`, {
        active: !u.active,
      });
      setMsg(r.data.message || "تم تحديث حالة الحساب");
      load();
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر تحديث الحساب");
    }
  };
  return (
    <>
      <PageTitle
        title="إدارة الحسابات"
        description="إنشاء حسابات الأطباء والمعامل وموظفي الإدارة، وإدارة حالة الحسابات."
      />
      <Notice message={msg} type="success" />
      <Notice message={err} type="error" />
      <div className="panel mb-4">
        <h5>إنشاء حساب موظف</h5>
        <form onSubmit={submit} className="row g-3">
          <div className="col-md-6">
            <label className="form-label">الاسم</label>
            <input
              aria-label="الاسم"
              className="form-control"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="col-md-6">
            <label className="form-label">البريد الإلكتروني</label>
            <input
              aria-label="البريد الإلكتروني"
              className="form-control"
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div className="col-md-4">
            <label className="form-label">كلمة المرور المؤقتة</label>
            <input
              aria-label="كلمة المرور المؤقتة"
              className="form-control"
              minLength="8"
              required
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
          </div>
          <div className="col-md-4">
            <label className="form-label">نوع الحساب</label>
            <select
              aria-label="نوع الحساب"
              className="form-select"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
            >
              <option value="doctor">دكتور</option>
              <option value="laboratory">معمل</option>
              <option value="admin">موظف إدارة</option>
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label">الهاتف</label>
            <input
              aria-label="الهاتف"
              className="form-control"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          {form.role === "doctor" && (
            <div className="col-md-4">
              <label className="form-label">التخصص</label>
              <input
                aria-label="التخصص"
                className="form-control"
                required
                placeholder="مثال: باطنة"
                value={form.specialty}
                onChange={(e) =>
                  setForm({ ...form, specialty: e.target.value })
                }
              />
            </div>
          )}
          <div className="col-12">
            <button className="btn btn-primary">إنشاء الحساب</button>
            {form.role === "laboratory" && (
              <small className="text-muted d-block mt-2">
                تدعم المنصة أكثر من معمل — لكل معمل بياناته وطلباته المعزولة.
              </small>
            )}
          </div>
        </form>
      </div>
      <div className="panel">
        <h5>الحسابات الحالية ({pagination.total})</h5>
        <div className="row g-2 mb-3">
          <div className="col-md-8">
            <input
              aria-label="ابحث بالاسم أو البريد الإلكتروني"
              className="form-control"
              placeholder="ابحث بالاسم أو البريد الإلكتروني"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="col-md-4">
            <select
              aria-label="تصفية حسب الدور"
              className="form-select"
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">كل الأدوار</option>
              <option value="patient">المرضى</option>
              <option value="doctor">الأطباء</option>
              <option value="laboratory">المعامل</option>
              <option value="admin">الإدارة</option>
            </select>
          </div>
        </div>
        <UserTable users={users} onToggle={toggleStatus} />
        <div className="d-flex align-items-center justify-content-between mt-3">
          <button
            className="btn btn-outline-primary btn-sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            السابق
          </button>
          <span>
            صفحة {page} من {pagination.pages || 1}
          </span>
          <button
            className="btn btn-outline-primary btn-sm"
            disabled={page >= (pagination.pages || 1)}
            onClick={() => setPage((p) => p + 1)}
          >
            التالي
          </button>
        </div>
      </div>
    </>
  );
}

function UserTable({ users, onToggle }) {
  return users.length ? (
    <div className="table-responsive">
      <table className="table align-middle">
        <thead>
          <tr>
            <th>الاسم</th>
            <th>البريد</th>
            <th>الدور</th>
            <th>التخصص</th>
            <th>الدكتور المسؤول</th>
            <th>الحالة</th>
            <th>إجراء</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u._id}>
              <td>{u.name}</td>
              <td>{u.email}</td>
              <td>
                <span className="role-chip">
                  {
                    {
                      patient: "مريض",
                      doctor: "دكتور",
                      laboratory: "معمل",
                      admin: "إدارة",
                    }[u.role]
                  }
                </span>
              </td>
              <td className="small">{u.specialty || "—"}</td>
              <td>{u.doctorId?.name || "—"}</td>
              <td>
                {u.active ? (
                  <span className="role-chip">نشط</span>
                ) : (
                  <span className="role-chip">موقوف</span>
                )}
              </td>
              <td>
                {onToggle && u.role !== "admin" ? (
                  <button
                    className={`btn btn-sm ${u.active ? "btn-outline-secondary" : "btn-outline-primary"}`}
                    onClick={() => onToggle(u)}
                  >
                    {u.active ? "إيقاف" : "تفعيل"}
                  </button>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty />
  );
}

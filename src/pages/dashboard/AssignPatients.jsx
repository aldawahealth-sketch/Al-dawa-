import { useState, useEffect } from "react";
import api from "../../api";
import { PageTitle, Notice, Empty } from "../../components/UI";

export function AssignPatients() {
  const [patients, setPatients] = useState([]),
    [doctors, setDoctors] = useState([]),
    [selected, setSelected] = useState({}),
    [msg, setMsg] = useState(""),
    [err, setErr] = useState("");
  const load = () =>
    Promise.all([
      api.get("/admin/users?role=patient&limit=50"),
      api.get("/admin/users?role=doctor&limit=50"),
    ]).then(([p, d]) => {
      setPatients(p.data.users);
      setDoctors(d.data.users);
    });
  useEffect(() => {
    load();
  }, []);
  const assign = async (id) => {
    setMsg("");
    setErr("");
    try {
      await api.patch(`/admin/patients/${id}/assign-doctor`, {
        doctorId: selected[id],
      });
      setMsg("تم تعيين الدكتور بنجاح");
      setPatients((p) =>
        p.map((x) =>
          x._id === id
            ? { ...x, doctorId: doctors.find((d) => d._id === selected[id]) }
            : x,
        ),
      );
    } catch (e) {
      setErr(e.response?.data?.message || "تعذر التعيين");
    }
  };
  return (
    <>
      <PageTitle
        title="توزيع المرضى"
        description="حدد الطبيب المسؤول عن متابعة كل مريض."
      />
      <Notice message={msg} type="success" />
      <Notice message={err} type="error" />
      <div className="panel">
        <div className="table-responsive">
          <table className="table align-middle">
            <thead>
              <tr>
                <th>المريض</th>
                <th>البريد</th>
                <th>الدكتور الحالي</th>
                <th>تعيين دكتور</th>
              </tr>
            </thead>
            <tbody>
              {patients.map((p) => (
                <tr key={p._id}>
                  <td>{p.name}</td>
                  <td>{p.email}</td>
                  <td>{p.doctorId?.name || "غير معين"}</td>
                  <td>
                    <div className="d-flex gap-2">
                      <select
                        aria-label="الطبيب المسؤول"
                        className="form-select"
                        value={selected[p._id] || p.doctorId?._id || ""}
                        onChange={(e) =>
                          setSelected({ ...selected, [p._id]: e.target.value })
                        }
                      >
                        <option value="">اختر دكتور</option>
                        {doctors.map((d) => (
                          <option key={d._id} value={d._id}>
                            {d.name}
                            {d.active ? "" : " (موقوف)"}
                          </option>
                        ))}
                      </select>
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={!selected[p._id] && !p.doctorId}
                        onClick={() => assign(p._id)}
                      >
                        حفظ
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!patients.length && <Empty text="لا يوجد مرضى مسجلون حتى الآن" />}
        {!doctors.length && (
          <Notice message="أنشئ حساب دكتور أولاً حتى تتمكن من توزيع المرضى." />
        )}
      </div>
    </>
  );
}

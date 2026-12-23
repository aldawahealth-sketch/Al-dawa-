import { useState, useEffect } from "react";
import api, { openReportFile } from "../../api";
import { PageTitle, Empty } from "../../components/UI";

export function LabHistory() {
  const [results, setResults] = useState([]),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all");
  useEffect(() => {
    api.get("/lab/results").then((r) => setResults(r.data.results));
  }, []);
  const visible = results.filter(
    (r) =>
      `${r.patientId?.name || ""} ${r.testName}`.includes(search) &&
      (filter === "all" ||
        (filter === "critical" && r.critical) ||
        (filter === "correction" && r.status === "correction_requested")),
  );
  return (
    <>
      <PageTitle
        title="سجل النتائج المرفوعة"
        description="ابحث في التقارير وراجع الحالات الحرجة وطلبات التصحيح."
      />
      <div className="panel">
        <div className="row g-2 mb-3">
          <div className="col-md-8">
            <input
              aria-label="بحث باسم المريض أو التحليل"
              className="form-control"
              placeholder="بحث باسم المريض أو التحليل"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="col-md-4">
            <select
              aria-label="تصفية النتائج"
              className="form-select"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">كل النتائج</option>
              <option value="critical">النتائج الحرجة</option>
              <option value="correction">طلبات التصحيح</option>
            </select>
          </div>
        </div>
        <div className="table-responsive">
          <table className="table">
            <thead>
              <tr>
                <th>المريض</th>
                <th>التحليل</th>
                <th>تاريخ الرفع</th>
                <th>الحالة</th>
                <th>الملف</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r._id}>
                  <td>{r.patientId?.name}</td>
                  <td>{r.testName}</td>
                  <td>{new Date(r.createdAt).toLocaleDateString("ar-EG")}</td>
                  <td>
                    <span className="role-chip">
                      {r.critical
                        ? "حرجة — تم التنبيه"
                        : r.status === "correction_requested"
                          ? "طلب تصحيح"
                          : r.status === "resolved"
                            ? "تمت معالجة التصحيح"
                            : r.status === "rejected"
                              ? "أُغلق طلب التصحيح"
                              : "متاحة للمريض"}
                    </span>
                  </td>
                  <td>
                    <button
                      className="btn btn-outline-primary btn-sm"
                      onClick={() =>
                        openReportFile(r._id).catch(() => setFilter((f) => f))
                      }
                    >
                      عرض الملف
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!visible.length && <Empty />}
      </div>
    </>
  );
}

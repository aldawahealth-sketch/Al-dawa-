import React from "react";

const flagLabel = {
  normal: "طبيعي",
  low: "منخفض",
  high: "مرتفع",
  critical: "حرج",
};
export function TestValuesTable({ values = [] }) {
  if (!values.length)
    return (
      <div className="text-muted small">
        لم تُسجل قيم رقمية لهذا التقرير. راجع ملف PDF الأصلي.
      </div>
    );
  return (
    <div className="table-responsive mt-3">
      <table className="table table-sm align-middle">
        <thead>
          <tr>
            <th>الفحص</th>
            <th>القيمة</th>
            <th>المدى المرجعي</th>
            <th>التصنيف</th>
            <th>شرح مبسط</th>
          </tr>
        </thead>
        <tbody>
          {values.map((v, i) => (
            <tr key={`${v.name}-${i}`}>
              <td>{v.name}</td>
              <td>
                {v.value} {v.unit}
              </td>
              <td>
                {v.referenceMin ?? "—"} – {v.referenceMax ?? "—"} {v.unit}
              </td>
              <td>
                <span
                  className={`badge ${v.flag === "normal" ? "text-bg-success" : v.flag === "critical" ? "text-bg-danger" : "text-bg-warning"}`}
                >
                  {flagLabel[v.flag] || "غير محدد"}
                </span>
              </td>
              <td>
                {v.explanation ||
                  "قارن القيمة بالمدى المرجعي وناقشها مع الطبيب."}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function TestValuesTimeline({ results = [] }) {
  const grouped = new Map();
  results.forEach((r) =>
    (r.testValues || []).forEach((v) => {
      const key = `${v.name}__${v.unit || ""}`;
      if (!grouped.has(key))
        grouped.set(key, { name: v.name, unit: v.unit || "", rows: [] });
      grouped
        .get(key)
        .rows.push({ ...v, date: r.createdAt, testName: r.testName });
    }),
  );
  const groups = [...grouped.values()].map((g) => ({
    ...g,
    rows: g.rows.sort((a, b) => new Date(a.date) - new Date(b.date)),
  }));
  if (!groups.length)
    return (
      <p className="text-muted small">
        لا توجد قيم منظمة كافية لرسم مقارنة زمنية. يضيف المعمل القيم أثناء رفع
        التقرير.
      </p>
    );
  return (
    <div className="mt-3">
      {groups.map((g, gi) => {
        const min = Math.min(...g.rows.map((x) => Number(x.value))),
          max = Math.max(...g.rows.map((x) => Number(x.value))),
          span = max - min || 1;
        const width = Math.max(300, 30 + (g.rows.length - 1) * 240 + 30);
        const pts = g.rows.map((x, i) => ({
          x: 30 + (g.rows.length === 1 ? 0 : (i * 240) / (g.rows.length - 1)),
          y: 130 - ((Number(x.value) - min) / span) * 100,
          ...x,
        }));
        return (
          <section
            className="border rounded p-3 mb-3"
            key={`${g.name}-${g.unit}-${gi}`}
          >
            <b>
              {g.name} {g.unit && `(${g.unit})`}
            </b>
            <div className="table-responsive">
              <svg
                viewBox={`0 0 ${width} 160`}
                width="100%"
                role="img"
                aria-label={`تغير ${g.name} عبر الزمن`}
              >
                <line
                  x1="20"
                  y1="130"
                  x2={width - 15}
                  y2="130"
                  stroke="currentColor"
                  opacity=".25"
                />
                {pts.length > 1 && (
                  <polyline
                    points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
                    fill="none"
                    stroke="#1686a5"
                    strokeWidth="3"
                  />
                )}
                {pts.map((p, i) => (
                  <g key={i}>
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r="5"
                      fill={
                        p.flag === "critical"
                          ? "#dc3545"
                          : p.flag === "high" || p.flag === "low"
                            ? "#d69b19"
                            : "#16865d"
                      }
                    />
                    <text
                      x={p.x}
                      y={p.y - 10}
                      textAnchor="middle"
                      fontSize="10"
                      fill="currentColor"
                    >
                      {p.value}
                    </text>
                    <text
                      x={p.x}
                      y="150"
                      textAnchor="middle"
                      fontSize="9"
                      fill="currentColor"
                    >
                      {new Date(p.date).toLocaleDateString("ar-EG", {
                        month: "short",
                        day: "numeric",
                      })}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
            <div className="small text-muted">
              {g.rows.length} قراءة · المقارنة لنفس اسم الفحص والوحدة فقط.
            </div>
          </section>
        );
      })}
      <div className="small text-muted">
        الرسوم للمراجعة الزمنية فقط ولا تُستخدم للتشخيص. يجب التأكد من توافق
        الوحدات والمدى المرجعي وظروف إجراء الفحص مع الطبيب.
      </div>
    </div>
  );
}

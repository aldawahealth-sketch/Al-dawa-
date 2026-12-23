import { useState, useEffect } from "react";
import api from "../../api";
import { PageTitle, Notice, Loading, Empty } from "../../components/UI";
import { Panel, fmt } from "./shared";
import { Bell } from "lucide-react";

export function NotificationCenter() {
  const [items, setItems] = useState([]),
    [loading, setLoading] = useState(true),
    [err, setErr] = useState("");
  const load = () =>
    api
      .get("/notifications")
      .then((r) => setItems(r.data.notifications || []))
      .catch((e) => setErr(e.response?.data?.message || "تعذر تحميل الإشعارات"))
      .finally(() => setLoading(false));
  useEffect(() => {
    load();
  }, []);
  const read = async (id) => {
    await api.patch(`/notifications/${id}/read`);
    setItems((a) =>
      a.map((x) =>
        x._id === id ? { ...x, readAt: new Date().toISOString() } : x,
      ),
    );
  };
  return (
    <>
      <PageTitle
        title="الإشعارات"
        description="تنبيهات النتائج الحرجة والتقارير والطلبات والمراجعات."
      />
      <Notice message={err} type="error" />
      <Panel title={`كل الإشعارات (${items.length})`}>
        {loading ? (
          <Loading />
        ) : items.length ? (
          items.map((n) => (
            <div className="note-item" key={n._id}>
              <div className="d-flex gap-2">
                <Bell color={n.type === "critical" ? "#dc3545" : "#0b6e91"} />
                <div className="flex-grow-1">
                  <b>{n.title}</b>
                  <p className="mb-1">{n.message}</p>
                  <small>
                    {fmt(n.createdAt)} ·{" "}
                    {n.readAt ? "تمت القراءة" : "غير مقروء"}
                  </small>
                </div>
                {!n.readAt && (
                  <button
                    className="btn btn-sm btn-outline-primary"
                    onClick={() => read(n._id)}
                  >
                    تمت القراءة
                  </button>
                )}
              </div>
            </div>
          ))
        ) : (
          <Empty text="لا توجد إشعارات حتى الآن" />
        )}
      </Panel>
    </>
  );
}

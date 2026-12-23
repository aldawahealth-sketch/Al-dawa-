import { useState, useEffect } from "react";
import api from "../../api";
import { PageTitle, Empty } from "../../components/UI";

export function PatientNotes() {
  const [notes, setNotes] = useState([]);
  useEffect(() => {
    api.get("/patients/notes").then((r) => setNotes(r.data.notes));
  }, []);
  return (
    <>
      <PageTitle
        title="متابعة الطبيب"
        description="ملاحظات المتابعة التي أضافها طبيبك."
      />
      <div className="panel">
        {notes.map((n) => (
          <div className="note-item" key={n._id}>
            <b>{n.doctorId?.name || "الطبيب"}</b>
            <small>{new Date(n.createdAt).toLocaleString("ar-EG")}</small>
            <p>{n.note}</p>
            {n.followUpDate && (
              <span>
                موعد المتابعة:{" "}
                {new Date(n.followUpDate).toLocaleDateString("ar-EG")}
              </span>
            )}
          </div>
        ))}
        {!notes.length && <Empty text="لا توجد ملاحظات متابعة حتى الآن" />}
      </div>
    </>
  );
}

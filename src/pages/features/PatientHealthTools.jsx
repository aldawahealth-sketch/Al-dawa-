import { useState, useEffect } from "react";
import api from "../../api";
import { PageTitle, Notice } from "../../components/UI";
import {
  AlertTriangle,
  FileText,
  Stethoscope,
  ShieldCheck,
} from "lucide-react";
import { Stat, Panel, fmt } from "./shared";
import {
  TestValuesTable,
  TestValuesTimeline,
} from "../../components/TestValuesPanel";

export function PatientHealthTools() {
  const [results, setResults] = useState([]),
    [notes, setNotes] = useState([]),
    [err, setErr] = useState("");
  useEffect(() => {
    Promise.all([api.get("/patients/results"), api.get("/patients/notes")])
      .then(([r, n]) => {
        setResults(r.data.results || []);
        setNotes(n.data.notes || []);
      })
      .catch((e) => setErr(e.response?.data?.message || "تعذر تحميل البيانات"));
  }, []);
  const critical = results.filter((r) => r.critical);
  return (
    <>
      <PageTitle
        title="المتابعة الصحية"
        description="ملخص تقاريرك وخطة تذكير توعوية ومساعد معلوماتي غير تشخيصي."
      />
      <Notice message={err} type="error" />
      {critical.length > 0 && (
        <div className="notice notice-error mb-3">
          <b>
            <AlertTriangle /> لديك {critical.length} تقرير/تقارير صنفها المعمل
            كحرجة.
          </b>
          <p className="mb-0">
            إذا ظهرت أعراض طارئة اتصل بالإسعاف 123 أو توجه للطوارئ. لا تنتظر رد
            المنصة.
          </p>
        </div>
      )}
      <div className="row g-3 mb-4">
        <Stat label="إجمالي التقارير" value={results.length} icon={FileText} />
        <Stat
          label="تقارير حرجة"
          value={critical.length}
          icon={AlertTriangle}
        />
        <Stat label="ملاحظات الطبيب" value={notes.length} icon={Stethoscope} />
      </div>
      <Panel title="شارة مصدر التقرير">
        <p>
          <ShieldCheck color="#16865d" /> التقارير المعروضة مرفوعة من حساب
          المعمل المسجل بالنظام. تحقق من اسم المعمل وتاريخ الرفع في كل تقرير.
        </p>
        {results.map((r) => (
          <div className="border-bottom py-2" key={r._id}>
            <div className="d-flex justify-content-between">
              <span>
                {r.testName} — {r.laboratoryId?.name || "معمل مسجل"}
                {r.beneficiaryName ? ` — المستفيد: ${r.beneficiaryName}` : ""}
              </span>
              <small>{fmt(r.createdAt)}</small>
            </div>
            <TestValuesTable values={r.testValues || []} />
          </div>
        ))}
      </Panel>
      <Panel title="خطة الفحوصات الوقائية">
        <p>
          يمكنك مناقشة الفحوصات المناسبة لعمرك وتاريخك الصحي وعوامل الخطورة مع
          طبيبك. لا توجد خطة موحدة تناسب الجميع.
        </p>
        <ul>
          <li>احتفظ بنسخ تقاريرك السابقة.</li>
          <li>اسأل طبيبك عن مواعيد المتابعة المناسبة.</li>
          <li>لا تبدأ أو توقف علاجًا بناءً على محتوى المنصة وحده.</li>
        </ul>
      </Panel>
      <Panel title="المساعد المعلوماتي">
        <div className="notice notice-info">
          هذا المساعد التوعوي لا يشخّص ولا يفسر نتائج التحاليل الفردية. استخدم
          تقرير المعمل الأصلي وناقش النتائج مع الطبيب.
        </div>
        <p>
          يمكنك استخدامه لفهم المصطلحات العامة في التقرير، لكن لا ترفع بيانات
          شخصية أو معلومات حساسة إلى خدمات خارجية.
        </p>
        <a
          href="https://www.who.int/health-topics"
          target="_blank"
          rel="noreferrer"
          className="btn btn-outline-primary btn-sm"
        >
          مصادر توعوية من منظمة الصحة العالمية
        </a>
      </Panel>
      <Panel title="مقارنة التقارير عبر الزمن">
        <p className="text-muted">
          القيم الزمنية تظهر عند إدخالها من المعمل مع الوحدات والمدى المرجعي.
        </p>
        <TestValuesTimeline results={results} />
      </Panel>
    </>
  );
}

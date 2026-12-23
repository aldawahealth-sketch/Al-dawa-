import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api";
import {
  Activity,
  ShieldCheck,
  Microscope,
  HeartPulse,
  ArrowLeft,
  CheckCircle2,
  Stethoscope,
  FileHeart,
  Users,
  Clock3,
  ScanSearch,
} from "lucide-react";
const services = [
  [
    Microscope,
    "تنظيم الفحوصات",
    "متابعة طلبات الفحوصات ونتائجها في مكان واحد.",
  ],
  [
    HeartPulse,
    "متابعة الحالة الصحية",
    "الاحتفاظ بسجل منظم يساعد على متابعة الحالة بمرور الوقت.",
  ],
  [ShieldCheck, "خصوصية البيانات", "إتاحة البيانات وفق صلاحيات كل حساب."],
  [Stethoscope, "متابعة الطبيب", "ربط المريض بالطبيب المسؤول عن متابعته."],
  [
    ScanSearch,
    "الكشف المبكر عن الأورام",
    "التوعية بأهمية الفحوصات المناسبة ومتابعتها بالتنسيق مع الطبيب المختص.",
  ],
];
export default function Home() {
  const [plans, setPlans] = useState([]);
  useEffect(() => {
    api
      .get("/plans")
      .then((r) => setPlans(r.data.plans || []))
      .catch(() => {});
  }, []);
  return (
    <>
      <section className="hero">
        <div className="hero-orb orb-one"></div>
        <div className="hero-orb orb-two"></div>
        <div className="container hero-grid">
          <div className="hero-copy">
            <span className="hero-pill">
              <span></span> رعاية صحية أكثر تنظيماً ووضوحاً
            </span>
            <h1>
              صحتك تستحق
              <br />
              <em>اهتماماً مبكراً</em>
            </h1>
            <p>
              الدواء منصة رقمية تساعدك على تنظيم الفحوصات الطبية ومتابعة نتائجك
              والتواصل مع الطبيب المسؤول عن حالتك في مساحة واحدة.
            </p>
            <div className="hero-actions">
              <Link className="btn btn-light btn-lg" to="/register">
                ابدأ رحلتك الصحية <ArrowLeft size={18} />
              </Link>
              <a className="hero-link" href="#how">
                اكتشف كيف نعمل
              </a>
            </div>
            <div className="hero-trust">
              <span>
                <CheckCircle2 /> متابعة منظمة
              </span>
              <span>
                <CheckCircle2 /> بيانات خاصة
              </span>
              <span>
                <CheckCircle2 /> تجربة سهلة
              </span>
            </div>
          </div>
          <div className="hero-visual">
            <div className="medical-card main-med-card">
              <div className="med-card-top">
                <span className="med-icon">
                  <Activity />
                </span>
                <span className="status-dot">منصة متابعة</span>
              </div>
              <h5>رحلتك الصحية في مكان واحد</h5>
              <p>تابع تقاريرك ومواعيدك وملاحظات الطبيب بسهولة.</p>
              <div className="health-line">
                <span></span>
              </div>
              <div className="mini-stats">
                <div>
                  <b>01</b>
                  <small>ملف صحي</small>
                </div>
                <div>
                  <b>24/7</b>
                  <small>وصول للمعلومات</small>
                </div>
                <div>
                  <b>آمن</b>
                  <small>صلاحيات محددة</small>
                </div>
              </div>
            </div>
            <div className="floating-card float-a">
              <span className="float-icon">
                <FileHeart />
              </span>
              <div>
                <b>نتائجك الطبية</b>
                <small>متاحة في حسابك</small>
              </div>
            </div>
            <div className="floating-card float-b">
              <span className="float-icon green">
                <ShieldCheck />
              </span>
              <div>
                <b>خصوصيتك أولاً</b>
                <small>وصول آمن للبيانات</small>
              </div>
            </div>
            <div className="hero-circle">
              <Activity size={42} />
            </div>
          </div>
        </div>
      </section>
      <section className="trust-strip">
        <div className="container trust-grid">
          <div>
            <Users />
            <b>متابعة مترابطة</b>
            <small>مريض وطبيب ومعمل</small>
          </div>
          <div>
            <FileHeart />
            <b>ملف صحي منظم</b>
            <small>تقاريرك في مكان واحد</small>
          </div>
          <div>
            <ShieldCheck />
            <b>خصوصية وأمان</b>
            <small>كل دور بصلاحياته</small>
          </div>
          <div>
            <Clock3 />
            <b>وصول أسهل</b>
            <small>في أي وقت ومن أي مكان</small>
          </div>
        </div>
      </section>
      <section className="section-pad" id="services">
        <div className="container">
          <div className="section-heading">
            <span className="eyebrow">خدمات المنصة</span>
            <h2>
              رعاية منظمة تبدأ من <em>خطوة واعية</em>
            </h2>
            <p>
              أدوات رقمية تساعد على ترتيب رحلة الفحص والمتابعة، مع بقاء القرار
              الطبي للمختص.
            </p>
          </div>
          <div className="row g-4 services-grid">
            {services.map(([Icon, title, desc], i) => (
              <div className="col-sm-6 col-lg" key={title}>
                <div className="service-card">
                  <div className="service-icon">
                    <Icon />
                  </div>
                  <span className="service-number">0{i + 1}</span>
                  <h5>{title}</h5>
                  <p>{desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
      <section className="section-pad packages-section" id="packages">
        <div className="container">
          <div className="section-heading">
            <span className="eyebrow">باقات الدواء</span>
            <h2>
              اختر <em>الباقة المناسبة</em>
            </h2>
            <p>أسعار الباقات كما هي موضحة أدناه.</p>
          </div>
          <div className="row g-4 justify-content-center">
            {plans.length ? (
              plans.map((p) => (
                <div className="col-md-6 col-lg-4" key={p._id}>
                  <div className="package-card">
                    <span className="package-name">{p.name}</span>
                    <div className="package-price">
                      {p.price === 0 ? (
                        "مجاني"
                      ) : (
                        <>
                          <bdi>{p.price}</bdi> <small>جنيه</small>
                        </>
                      )}
                    </div>
                    {(p.features || []).length > 0 && (
                      <ul className="package-features">
                        {p.features.slice(0, 6).map((f, i) => (
                          <li key={i}>
                            <CheckCircle2 size={15} />
                            {f}
                          </li>
                        ))}
                      </ul>
                    )}
                    <Link
                      className="btn btn-primary btn-sm mt-2"
                      to="/register"
                    >
                      اشترك الآن
                      <ArrowLeft size={15} />
                    </Link>
                  </div>
                </div>
              ))
            ) : (
              <div className="col-12">
                <div className="notice">
                  سيتم إدراج الباقات وأسعارها الرسمية هنا فور إعلانها من
                  الإدارة.
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
      <section className="how-section section-pad" id="how">
        <div className="container">
          <div className="section-heading">
            <span className="eyebrow">خطوات بسيطة</span>
            <h2>
              كيف تعمل منصة <em>الدواء؟</em>
            </h2>
            <p>من إنشاء حسابك إلى متابعة تقاريرك الصحية.</p>
          </div>
          <div className="steps-grid">
            <div className="step">
              <span>01</span>
              <h5>أنشئ حسابك</h5>
              <p>سجل بياناتك الأساسية وأنشئ ملفك الشخصي.</p>
            </div>
            <div className="step">
              <span>02</span>
              <h5>ابدأ المتابعة</h5>
              <p>يتم ربطك بالطبيب المسؤول عن متابعتك.</p>
            </div>
            <div className="step">
              <span>03</span>
              <h5>استلم نتائجك</h5>
              <p>يرفع المعمل التقرير ليظهر في حسابك مباشرة.</p>
            </div>
            <div className="step">
              <span>04</span>
              <h5>تابع مع طبيبك</h5>
              <p>راجع ملاحظات المتابعة وتواصل مع مقدم الرعاية.</p>
            </div>
          </div>
        </div>
      </section>
      <section className="cta-section">
        <div className="container cta-box">
          <div>
            <span className="eyebrow">ابدأ الآن</span>
            <h2>
              اجعل متابعة صحتك <em>أكثر سهولة</em>
            </h2>
            <p>أنشئ حسابك واحتفظ بمعلوماتك وتقاريرك الصحية في مساحة واحدة.</p>
          </div>
          <Link className="btn btn-primary btn-lg" to="/register">
            إنشاء حساب جديد <ArrowLeft />
          </Link>
        </div>
      </section>
      <div className="disclaimer container">
        <ShieldCheck size={19} />
        <p>
          الدواء منصة لتنظيم المعلومات والمتابعة الصحية، ولا تقدم تشخيصاً طبياً أو
          بديلاً عن استشارة الطبيب المختص. الكشف المبكر والفحوصات المناسبة
          يحددهما مقدم الرعاية وفق الإرشادات الطبية.
        </p>
      </div>
    </>
  );
}

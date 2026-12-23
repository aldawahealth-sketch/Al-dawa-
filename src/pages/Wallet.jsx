import { useEffect, useState, useRef } from "react";
import {
  Wallet,
  TrendingUp,
  Hourglass,
  Landmark,
  ArrowDownToLine,
  ReceiptText,
  ShieldCheck,
  Building2,
  UserRound,
  ImageUp,
  Copy,
  Eye,
  FileText,
} from "lucide-react";
import api from "../api";
import { useAuth } from "../context/AuthContext";
import { PageTitle, Loading, Empty, Notice } from "../components/UI";

const fmt = (d) => (d ? new Date(d).toLocaleString("ar-EG") : "—");
const egp = (n) =>
  `${(Number(n) || 0).toLocaleString("en-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;

const txnTypeLabels = {
  deposit: "شحن محفظة",
  payment: "دفع طلب",
  refund: "استرداد",
  reversal: "عكس موثق",
  adjustment: "تعديل إداري موثق",
  earnings_hold: "تجميع مستحقات",
  earnings_release: "تحرير مستحقات",
  withdrawal_hold: "تجميد طلب سحب",
  withdrawal_payout: "صرف سحب",
  withdrawal_reject: "إرجاع سحب مرفوض",
};
const bucketLabels = {
  available: "الرصيد المتاح",
  pending: "الرصيد المعلق",
  frozen: "الرصيد المجمد",
};
const depositStatusLabels = {
  pending: "بانتظار تأكيد الدفع",
  paid: "مؤكد — أُضيف للرصيد",
  failed: "فاشل",
  cancelled: "ملغى",
  expired: "منتهي الصلاحية",
};
const wdStatusLabels = {
  requested: "قيد المراجعة المالية",
  rejected: "مرفوض — أُعيد المبلغ",
  paid: "مصروف — تم التحويل",
};
const channelLabels = {
  vodafone_cash: "فودافون كاش",
  instapay: "إنستاباي",
  bank_account: "تحويل بنكي",
};

function Panel({ title, children, extra }) {
  return (
    <section className="panel mb-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h5 className="mb-0">{title}</h5>
        {extra}
      </div>
      {children}
    </section>
  );
}
function Stat({ label, value, icon: Icon = TrendingUp }) {
  return (
    <div className="col-md-3 col-6">
      <div className="stat-card h-100">
        <span>
          <Icon />
        </span>
        <div>
          <small>{label}</small>
          <h3>{value}</h3>
        </div>
      </div>
    </div>
  );
}
function TxnTable({ transactions }) {
  if (!transactions.length) return <Empty text="لا توجد معاملات بعد" />;
  return (
    <div className="table-responsive">
      <table className="table align-middle">
        <thead>
          <tr>
            <th>المرجع</th>
            <th>النوع</th>
            <th>المبلغ</th>
            <th>الرصيد قبل → بعد</th>
            <th>التفاصيل</th>
            <th>التاريخ</th>
          </tr>
        </thead>
        <tbody>
          {transactions.map((t) => (
            <tr key={t.id}>
              <td>
                <small>{t.refNumber}</small>
              </td>
              <td>
                <span className="role-chip">
                  {txnTypeLabels[t.type] || t.type}
                </span>
              </td>
              <td>
                <b
                  className={
                    t.direction === "credit" ? "text-success" : "text-danger"
                  }
                >
                  {t.direction === "credit" ? "+" : "−"}
                  {egp(t.amount)}
                </b>
                <small className="d-block text-muted">
                  {bucketLabels[t.bucket]}
                </small>
              </td>
              <td>
                <small>
                  {Number(t.balanceBefore).toFixed(2)} ←{" "}
                  {Number(t.balanceAfter).toFixed(2)}
                </small>
              </td>
              <td className="small">{t.description}</td>
              <td>
                <small>{fmt(t.createdAt)}</small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ================= محفظة العميل ================= */
function CopyButton({ value }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch {}
  };
  return (
    <button
      type="button"
      className="btn btn-sm btn-outline-primary"
      onClick={copy}
      title="نسخ"
    >
      {done ? (
        "تم النسخ ✓"
      ) : (
        <>
          <Copy size={14} /> نسخ
        </>
      )}
    </button>
  );
}

function PatientWalletSection() {
  const [wallet, setWallet] = useState(null);
  const [txns, setTxns] = useState([]);
  const [deposits, setDeposits] = useState([]);
  const [channels, setChannels] = useState([]);
  const [amount, setAmount] = useState("");
  const [manual, setManual] = useState({ transferRef: "", channel: "" });
  const [receipt, setReceipt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = () =>
    Promise.all([
      api.get("/wallet"),
      api.get("/wallet/deposits"),
      api.get("/wallet/channels").catch(() => ({ data: { channels: [] } })),
    ])
      .then(([w, d, c]) => {
        setWallet(w.data.wallet);
        setTxns(w.data.transactions || []);
        setDeposits(d.data.deposits || []);
        setChannels(c.data.channels || []);
        if (!manual.channel && c.data.channels?.length)
          setManual((m) => ({ ...m, channel: c.data.channels[0].key }));
      })
      .catch((e) => setErr(e.response?.data?.message || "تعذر تحميل المحفظة"));
  useEffect(() => {
    load();
  }, []);

  const submitManualDeposit = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    if (!receipt) {
      setErr("ارفع صورة الإيصال (JPG/PNG/WEBP أو PDF)");
      return;
    }
    if (!manual.transferRef.trim()) {
      setErr("اكتب رقم التحويل كما يظهر في الإيصال");
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("amount", String(Number(amount)));
      fd.append("transferRef", manual.transferRef.trim());
      fd.append("channel", manual.channel);
      fd.append("receipt", receipt);
      const r = await api.post("/wallet/deposits/manual", fd);
      setMsg(
        r.data.message ||
          "تم استلام طلب الشحن — بانتظار مراجعة الإدارة المالية",
      );
      setAmount("");
      setManual({ transferRef: "", channel: channels[0]?.key || "" });
      setReceipt(null);
      e.target.reset?.();
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر تسجيل طلب الشحن اليدوي");
    } finally {
      setBusy(false);
    }
  };

  const openReceipt = async (id) => {
    try {
      const r = await api.get(`/wallet/deposits/${id}/receipt`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(r.data);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      setErr("تعذر عرض الإيصال");
    }
  };

  if (!wallet) return <Loading />;
  return (
    <>
      <Notice message={err} type="error" />
      <Notice message={msg} type="success" />
      <div className="row g-3 mb-4">
        <div className="col-md-4">
          <div className="stat-card h-100">
            <span>
              <Wallet />
            </span>
            <div>
              <small>الرصيد المتاح للدفع</small>
              <h3>{egp(wallet.available)}</h3>
            </div>
          </div>
        </div>
        <div className="col-md-4">
          <div className="stat-card h-100">
            <span>
              <Hourglass />
            </span>
            <div>
              <small>عمليات شحن بانتظة التأكيد</small>
              <h3>{deposits.filter((d) => d.status === "pending").length}</h3>
            </div>
          </div>
        </div>
        <div className="col-md-4">
          <div className="stat-card h-100">
            <span>
              <ReceiptText />
            </span>
            <div>
              <small>آخر الحركات المالية</small>
              <h3>{txns.length}</h3>
            </div>
          </div>
        </div>
      </div>
      <div className="row g-4">
        <div className="col-lg-5">
          <Panel title="شحن المحفظة بالتحويل (إيصال موثق)">
            {channels.length ? (
              <>
                <div className="mb-3">
                  <label className="form-label">
                    1) حوّل المبلغ إلى إحدى القنوات الرسمية:
                  </label>
                  <div className="d-flex flex-column gap-2">
                    {channels.map((c) => (
                      <div className="channel-card" key={c.key}>
                        <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
                          <b>{c.label}</b>
                          <div className="d-flex align-items-center gap-2">
                            <bdi className="channel-number">{c.number}</bdi>
                            <CopyButton value={c.number} />
                          </div>
                        </div>
                        {(c.accountName || c.bankName) && (
                          <small className="text-muted d-block">
                            {c.accountName}
                            {c.bankName ? ` — ${c.bankName}` : ""}
                          </small>
                        )}
                        {c.instructions && (
                          <small className="text-muted d-block">
                            {c.instructions}
                          </small>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                <form onSubmit={submitManualDeposit}>
                  <label className="form-label">
                    2) سجّل بيانات التحويل وارفع صورة الإيصال:
                  </label>
                  <label className="form-label small mt-2">
                    المبلغ المحوّل (جنيه)
                  </label>
                  <input
                    aria-label="المبلغ المحوّل (جنيه)"
                    className="form-control mb-2"
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="مثال: 500"
                  />
                  <label className="form-label small">قناة الدفع</label>
                  <select
                    aria-label="قناة الدفع"
                    className="form-select mb-2"
                    value={manual.channel}
                    onChange={(e) =>
                      setManual({ ...manual, channel: e.target.value })
                    }
                  >
                    {channels.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <label className="form-label small">
                    رقم التحويل / عملية الدفع (كما في الإيصال)
                  </label>
                  <input
                    aria-label="رقم التحويل / عملية الدفع (كما في الإيصال)"
                    className="form-control mb-2"
                    required
                    value={manual.transferRef}
                    onChange={(e) =>
                      setManual({ ...manual, transferRef: e.target.value })
                    }
                    placeholder="رقم عملية التحويل"
                  />
                  <label className="form-label small">
                    صورة الإيصال (JPG/PNG/WEBP أو PDF — 8MB كحد أقصى)
                  </label>
                  <div className="receipt-input d-flex align-items-center gap-2 mb-3">
                    <span className="receipt-icon">
                      <ImageUp size={18} />
                    </span>
                    <input
                      aria-label="ملف الإيصال"
                      className="form-control"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      required
                      onChange={(e) => setReceipt(e.target.files?.[0] || null)}
                    />
                  </div>
                  {receipt && (
                    <small className="text-muted d-block mb-2">
                      {receipt.name} ({(receipt.size / 1024).toFixed(0)} ك.ب)
                    </small>
                  )}
                  <button className="btn btn-primary" disabled={busy}>
                    {busy ? "..." : "إرسال طلب الشحن بالإيصال"}
                  </button>
                </form>
                <div className="notice notice-info mt-3">
                  يراجع القسم المالي الإيصال ويتأكد من وصول المبلغ فعليًا قبل
                  إضافة الرصيد — رقم التحويل لا يُقبل مرتين، والإيصال لا يظهر إلا
                  لك وللإدارة المالية.
                </div>
              </>
            ) : (
              <div className="notice">
                لم تُفعّل قنوات الدفع اليدوي بعد — تواصل مع الإدارة المالية
                لتفعيلها من الإعدادات.
              </div>
            )}
          </Panel>
          <Panel title={`طلبات الشحن (${deposits.length})`}>
            {deposits.length ? (
              deposits.map((d) => (
                <div className="note-item" key={d.id || d._id}>
                  <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
                    <b>{egp(d.amountPiast / 100)}</b>
                    <span className="role-chip">
                      {depositStatusLabels[d.status] || d.status}
                    </span>
                  </div>
                  <small className="text-muted d-block">
                    مرجع الدفع: {d.paymentRef} · {fmt(d.createdAt)}
                    {d.confirmedAt ? ` · مؤكد ${fmt(d.confirmedAt)}` : ""}
                  </small>
                  {d.method === "manual_bank" && (
                    <small className="text-muted d-block">
                      قناة التحويل:{" "}
                      {channelLabels[d.channel] || d.channel || "—"} · رقم
                      التحويل: {d.transferRef || "—"}
                    </small>
                  )}
                  {d.hasReceipt && (
                    <button
                      className="btn btn-sm btn-outline-primary mt-2"
                      onClick={() => openReceipt(d.id || d._id)}
                    >
                      <Eye size={14} /> عرض الإيصال
                    </button>
                  )}
                  {d.status === "pending" && (
                    <small className="text-muted d-block mt-1">
                      بانتظار تحقق الإدارة المالية من وصول المبلغ.
                    </small>
                  )}
                </div>
              ))
            ) : (
              <Empty text="لا توجد طلبات شحن" />
            )}
          </Panel>
        </div>
        <div className="col-lg-7">
          <Panel title="سجل المعاملات المالية (دفتر المحفظة)">
            <TxnTable transactions={txns} />
            <small className="text-muted d-block mt-2">
              كل معاملة برقم مرجعي فريد وتظهر الرموز قبلها وبعدها — المعاملات
              غير قابلة للتعديل أو الحذف.
            </small>
          </Panel>
        </div>
      </div>
    </>
  );
}

/* ================= محفظة المعمل والطبيب ================= */
function PatientWithdrawal() {
  const [amount, setAmount] = useState(""), [destination, setDestination] = useState("");
  const [items, setItems] = useState([]), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false);
  const load = () => api.get("/wallet/withdrawals").then((r) => setItems(r.data.withdrawals || [])).catch(() => setMsg("تعذر تحميل طلبات السحب"));
  useEffect(() => { load(); }, []);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.post("/wallet/withdrawals", { amount: Number(amount), destination, method: "bank_transfer" });
      setMsg(r.data.message); setAmount(""); load();
    } catch (err) { setMsg(err.response?.data?.message || "تعذر إرسال الطلب"); }
    setBusy(false);
  };
  return (
    <Panel title="طلب سحب رصيد">
      {msg && <div className="alert alert-info">{msg}</div>}
      <form onSubmit={submit}>
        <input className="form-control mb-2" type="number" min="1" step="0.01" required placeholder="المبلغ (ج)" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <input className="form-control mb-2" required placeholder="رقم الحساب أو المحفظة لاستلام المبلغ" value={destination} onChange={(e) => setDestination(e.target.value)} />
        <button className="btn btn-primary" disabled={busy}>إرسال الطلب</button>
      </form>
      {items.map((w) => (
        <div key={w._id} className="border-top pt-2 mt-2">
          {w.amountPiast / 100} ج — {{ requested: "قيد المراجعة", paid: "تم التحويل", rejected: "مرفوض" }[w.status] || w.status}
        </div>
      ))}
    </Panel>
  );
}

function EarningsWalletSection() {
  const { user } = useAuth();
  const [wallet, setWallet] = useState(null);
  const [txns, setTxns] = useState([]);
  const [withdrawals, setWithdrawals] = useState([]);
  const [form, setForm] = useState({
    amount: "",
    method: "bank_transfer",
    destination: "",
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = () =>
    api
      .get("/wallet/earnings")
      .then((r) => {
        setWallet(r.data.wallet);
        setTxns(r.data.transactions || []);
        setWithdrawals(r.data.withdrawals || []);
      })
      .catch((e) =>
        setErr(e.response?.data?.message || "تعذر تحميل المستحقات"),
      );
  useEffect(() => {
    load();
  }, []);

  const submitWithdrawal = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    setBusy(true);
    try {
      const r = await api.post("/wallet/withdrawals", {
        amount: Number(form.amount),
        method: form.method,
        destination: form.destination,
      });
      setMsg(r.data.message);
      setForm({ amount: "", method: "bank_transfer", destination: "" });
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر تسجيل طلب السحب");
    } finally {
      setBusy(false);
    }
  };

  if (!wallet) return <Loading />;
  return (
    <>
      <Notice message={err} type="error" />
      <Notice message={msg} type="success" />
      <div className="row g-3 mb-4">
        <div className="col-md-4">
          <div className="stat-card h-100">
            <span>
              <Hourglass />
            </span>
            <div>
              <small>مستحقات معلقة (لم تتحقق شروطها)</small>
              <h3>{egp(wallet.pending)}</h3>
            </div>
          </div>
        </div>
        <div className="col-md-4">
          <div className="stat-card h-100">
            <span>
              <Wallet />
            </span>
            <div>
              <small>متاح للسحب</small>
              <h3>{egp(wallet.available)}</h3>
            </div>
          </div>
        </div>
        <div className="col-md-4">
          <div className="stat-card h-100">
            <span>
              <Landmark />
            </span>
            <div>
              <small>مجمد في طلبات سحب قيد المراجعة</small>
              <h3>{egp(wallet.frozen)}</h3>
            </div>
          </div>
        </div>
      </div>
      <div className="notice notice-info mb-4">
        {user.role === "doctor"
          ? "تُحرر أتعابك عند اعتماد مراجعتك الطبية وإرسالها للعميل — مرتبطة بالخدمة الفعلية لكل طلب."
          : "تُحرر مستحقاتك بعد اكتمال خدمة الطلب ورفع النتيجة، وقبل ذلك تبقى معلقة وفق سياسة المنصة."}
      </div>
      <div className="row g-4">
        <div className="col-lg-5">
          <Panel title="طلب سحب مستحقات">
            <form onSubmit={submitWithdrawal}>
              <label className="form-label">
                المبلغ (جنيه — من الرصيد المتاح)
              </label>
              <input
                aria-label="المبلغ (جنيه — من الرصيد المتاح)"
                className="form-control mb-3"
                type="number"
                min="1"
                step="0.01"
                required
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                placeholder="مثال: 1000"
              />
              <label className="form-label">وسيلة الاستلام</label>
              <select
                aria-label="وسيلة الاستلام"
                className="form-select mb-3"
                value={form.method}
                onChange={(e) => setForm({ ...form, method: e.target.value })}
              >
                <option value="bank_transfer">تحويل بنكي</option>
                <option value="cash_office">صرف نقدي بالمكتب</option>
                <option value="other">أخرى</option>
              </select>
              <label className="form-label">
                بيانات الاستلام (رقم الحساب / المحفظة)
              </label>
              <input
                aria-label="بيانات الاستلام (رقم الحساب / المحفظة)"
                className="form-control mb-3"
                required
                value={form.destination}
                onChange={(e) =>
                  setForm({ ...form, destination: e.target.value })
                }
                placeholder="بيانات التحويل الخاصة بك"
              />
              <button className="btn btn-primary" disabled={busy}>
                {busy ? "..." : "إرسال طلب السحب"}
              </button>
            </form>
            <div className="notice mt-3">
              يجمَّد المبلغ فورًا عند الطلب، ولا يُصرف إلا بعد تنفيذ تحويل فعلي
              ومرجعه موثق من القسم المالي.
            </div>
          </Panel>
          <Panel title={`طلبات السحب (${withdrawals.length})`}>
            {withdrawals.length ? (
              withdrawals.map((w) => (
                <div className="note-item" key={w._id}>
                  <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
                    <b>{egp(w.amountPiast / 100)}</b>
                    <span className="role-chip">
                      {wdStatusLabels[w.status] || w.status}
                    </span>
                  </div>
                  <small className="text-muted d-block">
                    {fmt(w.createdAt)} ·{" "}
                    {w.method === "bank_transfer"
                      ? "تحويل بنكي"
                      : w.method === "cash_office"
                        ? "صرف نقدي"
                        : "أخرى"}
                  </small>
                  {w.transferRef && (
                    <small className="d-block">
                      مرجع التحويل: {w.transferRef} · {fmt(w.paidAt)}
                    </small>
                  )}
                  {w.rejectionReason && (
                    <small className="d-block text-danger">
                      سبب الرفض: {w.rejectionReason}
                    </small>
                  )}
                </div>
              ))
            ) : (
              <Empty text="لا توجد طلبات سحب" />
            )}
          </Panel>
        </div>
        <div className="col-lg-7">
          <Panel title="سجل المعاملات المالية (دفتر المستحقات)">
            <TxnTable transactions={txns} />
          </Panel>
        </div>
      </div>
    </>
  );
}

/* ================= الصفحة الموحدة ================= */
export default function WalletPage() {
  const { user } = useAuth();
  return (
    <>
      <PageTitle
        title={
          user.role === "patient"
            ? "محفظتي"
            : user.role === "doctor"
              ? "الأتعاب والمحفظة"
              : "المستحقات المالية"
        }
        description={
          user.role === "patient"
            ? "رصيدك وعملياتك المالية — شحن موثق، دفع الطلبات، واستردادات بأثر كامل."
            : "مستحقاتك المالية وطلبات السحب ودفتر معاملاتك الموثق."
        }
      />
      {user.role === "patient" ? (
        <>
          <PatientWalletSection />
          <PatientWithdrawal />
        </>
      ) : (
        <EarningsWalletSection />
      )}
      <div className="dashboard-tip">
        <b>الأمان المالي</b>
        <p>
          لا يمكن لأي مستخدم تعديل رصيده بنفسه — كل حركة برقم مرجعي فريد وسجل
          قبل/بعد، والعمليات الحساسة تحتاج تأكيدًا حقيقيًا موثقًا. في حال وجود شكوى
          مالية استخدم صفحة الدعم والشكاوى.
        </p>
      </div>
    </>
  );
}

/* ================= إدارة المحافظ (أدمن — تبويب داخل إدارة الشبكة) ================= */
export function AdminWallets() {
  const [tab, setTab] = useState("report");
  const [report, setReport] = useState(null);
  const [wallets, setWallets] = useState([]);
  const [walletsMeta, setWalletsMeta] = useState({
    page: 1,
    pages: 1,
    total: 0,
  });
  const [walletsSearch, setWalletsSearch] = useState("");
  const [deposits, setDeposits] = useState([]);
  const [withdrawals, setWithdrawals] = useState([]);
  const [txns, setTxns] = useState([]);
  const [txnsMeta, setTxnsMeta] = useState({ page: 1, pages: 1, total: 0 });
  const [adj, setAdj] = useState({ userId: "", amount: "", reason: "" });
  const [recon, setRecon] = useState(null);
  const [reconBusy, setReconBusy] = useState(false);
  const [channels, setChannels] = useState(null);
  const [msg, setMsg] = useState("");
  const adjKey = useRef(null);
  const [err, setErr] = useState("");

  const load = () => {
    setErr("");
    const jobs = [];
    if (tab === "report" && !report)
      jobs.push(api.get("/admin/wallet/report").then((r) => setReport(r.data)));
    if (tab === "wallets")
      jobs.push(
        api
          .get(
            `/admin/wallet/wallets?search=${encodeURIComponent(walletsSearch)}&page=${walletsMeta.page}`,
          )
          .then((r) => {
            setWallets(r.data.wallets || []);
            setWalletsMeta((m) => ({ ...m, ...(r.data.pagination || {}) }));
          }),
      );
    if (tab === "deposits")
      jobs.push(
        api
          .get("/admin/wallet/deposits")
          .then((r) => setDeposits(r.data.deposits || [])),
      );
    if (tab === "withdrawals")
      jobs.push(
        api
          .get("/admin/wallet/withdrawals")
          .then((r) => setWithdrawals(r.data.withdrawals || [])),
      );
    if (tab === "txns")
      jobs.push(
        api
          .get(`/admin/wallet/transactions?page=${txnsMeta.page}&limit=30`)
          .then((r) => {
            setTxns(r.data.transactions || []);
            setTxnsMeta((m) => ({ ...m, ...(r.data.pagination || {}) }));
          }),
      );
    if (tab === "channels")
      jobs.push(
        api
          .get("/admin/financial/settings")
          .then((r) => setChannels(r.data.settings?.paymentChannels || [])),
      );
    Promise.all(jobs).catch((e) =>
      setErr(e.response?.data?.message || "تعذر تحميل البيانات"),
    );
  };
  useEffect(() => {
    load();
  }, [tab]);

  const saveChannels = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      const r = await api.patch("/admin/financial/channels", { channels });
      setChannels(r.data.channels || channels);
      setMsg(r.data.message || "تم تحديث قنوات الدفع");
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر تحديث قنوات الدفع");
    }
  };
  const editChannel = (i, field, value) =>
    setChannels((cs) =>
      cs.map((c, ix) => (ix === i ? { ...c, [field]: value } : c)),
    );

  const confirmDeposit = async (d) => {
    const note = window.prompt(
      `تأكيد شحن ${egp(d.amountPiast / 100)} لـ ${d.userId?.name || ""}${d.transferRef ? ` — رقم التحويل ${d.transferRef}` : ""}\nتأكد أولًا من وصول المبلغ فعليًا ووثّق سبب التأكيد (إلزامي):`,
    );
    if (!note?.trim()) return;
    try {
      const r = await api.post(`/admin/wallet/deposits/${d._id}/confirm`, {
        note,
      });
      setMsg(r.data.message);
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر التأكيد");
    }
  };
  const failDeposit = async (d) => {
    const note = window.prompt("سبب إلغاء طلب الشحن (إلزامي):");
    if (!note?.trim()) return;
    try {
      const r = await api.post(`/admin/wallet/deposits/${d._id}/fail`, {
        note,
      });
      setMsg(r.data.message);
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر الإلغاء");
    }
  };
  const viewDepositReceipt = async (d) => {
    try {
      const r = await api.get(`/wallet/deposits/${d._id}/receipt`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(r.data);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      setErr("تعذر عرض الإيصال");
    }
  };
  const approveWithdrawal = async (w) => {
    const transferRef = window.prompt(
      `موافقة سحب ${egp(w.amountPiast / 100)} لـ ${w.userId?.name || ""} — أدخل مرجع التحويل الفعلي (إلزامي — لا صرف قبل تنفيذ التحويل):`,
    );
    if (!transferRef?.trim()) return;
    try {
      const r = await api.post(`/admin/wallet/withdrawals/${w._id}/approve`, {
        transferRef,
      });
      setMsg(r.data.message);
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر الصرف");
    }
  };
  const rejectWithdrawal = async (w) => {
    const reason = window.prompt(
      "سبب رفض طلب السحب (إلزامي — يُعاد المبلغ للمتاح):",
    );
    if (!reason?.trim()) return;
    try {
      const r = await api.post(`/admin/wallet/withdrawals/${w._id}/reject`, {
        reason,
      });
      setMsg(r.data.message);
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر الرفض");
    }
  };
  const submitAdjustment = async (e) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      // نفس المفتاح لإعادة إرسال نفس التعديل؛ يتغير إذا تغيرت البيانات أو نجحت العملية
      const body = { ...adj, amount: Number(adj.amount) };
      const sig = JSON.stringify(body);
      if (adjKey.current?.sig !== sig)
        adjKey.current = { sig, key: `${Date.now()}-${Math.random().toString(36).slice(2)}` };
      const r = await api.post("/admin/wallet/adjustments", body, {
        headers: { "Idempotency-Key": adjKey.current.key },
      });
      adjKey.current = null;
      setMsg(r.data.message);
      setAdj({ userId: "", amount: "", reason: "" });
      load();
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر التعديل");
    }
  };

  const runReconcile = async () => {
    setReconBusy(true);
    setErr("");
    setMsg("");
    try {
      const r = await api.get("/admin/wallet/reconcile");
      setRecon(r.data);
      if (r.data.ok)
        setMsg(
          `مطابقة ناجحة: ${r.data.checkedWallets} محفظة مطابقة للدفتر تمامًا`,
        );
      else
        setErr(
          `كشفت المطابقة ${r.data.issues.length} اختلافًا في الأرصدة — راجع التفاصيل`,
        );
    } catch (ex) {
      setErr(ex.response?.data?.message || "تعذر تنفيذ المطابقة");
    } finally {
      setReconBusy(false);
    }
  };

  const tabs = [
    ["report", "التقرير المالي", TrendingUp],
    ["wallets", "المحافظ", Wallet],
    ["deposits", "طلبات الشحن", ArrowDownToLine],
    ["withdrawals", "السحوبات", Landmark],
    ["txns", "دفتر المعاملات", ReceiptText],
    ["channels", "قنوات الدفع", Building2],
    ["reconcile", "مطابقة الأرصدة", ShieldCheck],
    ["adjust", "تعديل موثق", ShieldCheck],
  ];
  return (
    <>
      <Notice message={err} type="error" />
      <Notice message={msg} type="success" />
      <div className="d-flex flex-wrap gap-2 mb-3">
        {tabs.map(([id, label, I]) => (
          <button
            key={id}
            className={`btn btn-sm ${tab === id ? "btn-primary" : "btn-outline-primary"}`}
            onClick={() => setTab(id)}
          >
            <I size={15} /> {label}
          </button>
        ))}
      </div>

      {tab === "report" && report && (
        <>
          <div className="row g-3 mb-4">
            <Stat
              label="أموال العملاء (التزام مالي)"
              value={egp(report.separation.customerFundsLiability)}
              icon={UserRound}
            />
            <Stat
              label="إيراد المنصة المعترف به"
              value={egp(report.separation.platformRecognizedRevenue)}
              icon={Building2}
            />
            <Stat
              label="دفعات من المحفظة"
              value={`${report.walletPayments.count} (${egp(report.walletPayments.total)})`}
              icon={ReceiptText}
            />
            <Stat
              label="استردادات"
              value={`${report.refunds.count} (${egp(report.refunds.total)})`}
              icon={ReceiptText}
            />
          </div>
          <div className="notice notice-info mb-4">
            {report.separation.note}
          </div>
          <div className="row g-4">
            <div className="col-lg-6">
              <Panel title="مستحقات المعامل">
                <div className="table-responsive">
                  <table className="table table-sm">
                    <thead>
                      <tr>
                        <th>متاح</th>
                        <th>معلق</th>
                        <th>مجمد</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>{egp(report.roles.laboratory.available)}</td>
                        <td>{egp(report.roles.laboratory.pending)}</td>
                        <td>{egp(report.roles.laboratory.frozen)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </Panel>
            </div>
            <div className="col-lg-6">
              <Panel title="أتعاب الأطباء">
                <div className="table-responsive">
                  <table className="table table-sm">
                    <thead>
                      <tr>
                        <th>متاح</th>
                        <th>معلق</th>
                        <th>مجمد</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>{egp(report.roles.doctor.available)}</td>
                        <td>{egp(report.roles.doctor.pending)}</td>
                        <td>{egp(report.roles.doctor.frozen)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </Panel>
            </div>
            <div className="col-lg-6">
              <Panel title="الشحن (إجمالي)">
                <div className="table-responsive">
                  <table className="table table-sm">
                    <thead>
                      <tr>
                        <th>الحالة</th>
                        <th>العدد</th>
                        <th>الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(report.deposits).map(([k, v]) => (
                        <tr key={k}>
                          <td>{depositStatusLabels[k] || k}</td>
                          <td>{v.count}</td>
                          <td>{egp(v.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </div>
            <div className="col-lg-6">
              <Panel title="السحوبات (إجمالي)">
                <div className="table-responsive">
                  <table className="table table-sm">
                    <thead>
                      <tr>
                        <th>الحالة</th>
                        <th>العدد</th>
                        <th>الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(report.withdrawals).map(([k, v]) => (
                        <tr key={k}>
                          <td>{wdStatusLabels[k] || k}</td>
                          <td>{v.count}</td>
                          <td>{egp(v.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </div>
          </div>
        </>
      )}

      {tab === "wallets" && (
        <Panel title={`المحافظ (${walletsMeta.total || 0})`}>
          <div className="row g-2 mb-3">
            <div className="col-md-8">
              <input
                aria-label="بحث باسم المستخدم أو البريد"
                className="form-control"
                placeholder="بحث باسم المستخدم أو البريد"
                value={walletsSearch}
                onChange={(e) => setWalletsSearch(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && load()}
              />
            </div>
            <div className="col-md-4">
              <button className="btn btn-outline-primary btn-sm" onClick={load}>
                بحث
              </button>
            </div>
          </div>
          {wallets.length ? (
            <div className="table-responsive">
              <table className="table align-middle">
                <thead>
                  <tr>
                    <th>المستخدم</th>
                    <th>الدور</th>
                    <th>متاح</th>
                    <th>معلق</th>
                    <th>مجمد</th>
                    <th>آخر تحديث</th>
                  </tr>
                </thead>
                <tbody>
                  {wallets.map((w) => (
                    <tr key={w.id}>
                      <td>
                        {w.user ? (
                          <>
                            {w.user.name}
                            <small className="d-block text-muted">
                              {w.user.email}
                            </small>
                          </>
                        ) : (
                          <b>محفظة المنصة</b>
                        )}
                      </td>
                      <td>
                        <span className="role-chip">
                          {
                            {
                              patient: "عميل",
                              laboratory: "معمل",
                              doctor: "طبيب",
                              platform: "المنصة",
                            }[w.role]
                          }
                        </span>
                      </td>
                      <td>
                        <b>{egp(w.available)}</b>
                      </td>
                      <td>{egp(w.pending)}</td>
                      <td>{egp(w.frozen)}</td>
                      <td>
                        <small>{fmt(w.updatedAt)}</small>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty text="لا توجد محافظ مطابقة" />
          )}
          <div className="d-flex align-items-center justify-content-between mt-3">
            <button
              className="btn btn-outline-primary btn-sm"
              disabled={walletsMeta.page <= 1}
              onClick={() => {
                setWalletsMeta((m) => ({ ...m, page: m.page - 1 }));
                setTimeout(load, 50);
              }}
            >
              السابق
            </button>
            <span>
              صفحة {walletsMeta.page} من {walletsMeta.pages || 1}
            </span>
            <button
              className="btn btn-outline-primary btn-sm"
              disabled={walletsMeta.page >= (walletsMeta.pages || 1)}
              onClick={() => {
                setWalletsMeta((m) => ({ ...m, page: m.page + 1 }));
                setTimeout(load, 50);
              }}
            >
              التالي
            </button>
          </div>
        </Panel>
      )}

      {tab === "deposits" && (
        <Panel title={`طلبات الشحن (${deposits.length})`}>
          {deposits.length ? (
            deposits.map((d) => (
              <div className="note-item" key={d._id}>
                <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
                  <div>
                    <b>{egp(d.amountPiast / 100)}</b> —{" "}
                    {d.userId?.name || "عميل"}
                    <small className="d-block text-muted">
                      {d.userId?.email}
                    </small>
                    {d.method === "manual_bank" && (
                      <small className="d-block text-muted">
                        قناة: {channelLabels[d.channel] || d.channel || "—"} ·
                        رقم التحويل: <bdi>{d.transferRef || "—"}</bdi>
                      </small>
                    )}
                  </div>
                  <div className="d-flex gap-1 flex-wrap align-items-start">
                    <span className="role-chip">
                      {depositStatusLabels[d.status] || d.status}
                    </span>
                    {d.hasReceipt && (
                      <button
                        className="btn btn-sm btn-outline-primary"
                        onClick={() => viewDepositReceipt(d)}
                      >
                        <Eye size={14} /> الإيصال
                      </button>
                    )}
                    {(d.status === "pending" || (d.status === "paid" && !d.creditedTxn)) && (
                      <>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => confirmDeposit(d)}
                        >
                          تأكيد موثق
                        </button>
                        {d.status === "pending" && (
                          <button
                            className="btn btn-sm btn-outline-secondary"
                            onClick={() => failDeposit(d)}
                          >
                            إلغاء
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <small className="text-muted d-block">
                  مرجع الدفع {d.paymentRef} · {fmt(d.createdAt)}
                  {d.note ? ` · ${d.note}` : ""}
                  {d.failureNote ? ` · سبب الرفض: ${d.failureNote}` : ""}
                </small>
              </div>
            ))
          ) : (
            <Empty text="لا توجد طلبات شحن" />
          )}
          <div className="notice notice-info mt-3">
            طلبات الشحن اليدوي تصل بإيصال ورقم تحويل — تأكد من وصول المبلغ فعليًا
            قبل التأكيد. رقم التحويل لا يُقبل مرتين، والرصيد يُضاف مرة واحدة فقط.
          </div>
        </Panel>
      )}

      {tab === "withdrawals" && (
        <Panel title={`طلبات السحب (${withdrawals.length})`}>
          {withdrawals.length ? (
            withdrawals.map((w) => (
              <div className="note-item" key={w._id}>
                <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
                  <div>
                    <b>{egp(w.amountPiast / 100)}</b> — {w.userId?.name || ""} (
                    {w.role === "doctor" ? "طبيب" : w.role === "patient" ? "عميل" : "معمل"})
                    <small className="d-block text-muted">
                      {w.destination}
                    </small>
                  </div>
                  <div className="d-flex gap-1 flex-wrap align-items-start">
                    <span className="role-chip">
                      {wdStatusLabels[w.status] || w.status}
                    </span>
                    {w.status === "requested" && (
                      <>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => approveWithdrawal(w)}
                        >
                          صرف بمرجع تحويل
                        </button>
                        <button
                          className="btn btn-sm btn-outline-danger"
                          onClick={() => rejectWithdrawal(w)}
                        >
                          رفض
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <small className="text-muted d-block">
                  {fmt(w.createdAt)}
                  {w.transferRef ? ` · مرجع التحويل ${w.transferRef}` : ""}
                  {w.rejectionReason
                    ? ` · سبب الرفض: ${w.rejectionReason}`
                    : ""}
                </small>
              </div>
            ))
          ) : (
            <Empty text="لا توجد طلبات سحب" />
          )}
        </Panel>
      )}

      {tab === "txns" && (
        <Panel title={`دفتر المعاملات المالية (${txnsMeta.total || 0})`}>
          <TxnTable transactions={txns} />
          <div className="d-flex align-items-center justify-content-between mt-3">
            <button
              className="btn btn-outline-primary btn-sm"
              disabled={txnsMeta.page <= 1}
              onClick={() => {
                setTxnsMeta((m) => ({ ...m, page: m.page - 1 }));
                setTimeout(load, 50);
              }}
            >
              السابق
            </button>
            <span>
              صفحة {txnsMeta.page} من {txnsMeta.pages || 1}
            </span>
            <button
              className="btn btn-outline-primary btn-sm"
              disabled={txnsMeta.page >= (txnsMeta.pages || 1)}
              onClick={() => {
                setTxnsMeta((m) => ({ ...m, page: m.page + 1 }));
                setTimeout(load, 50);
              }}
            >
              التالي
            </button>
          </div>
        </Panel>
      )}

      {tab === "channels" && (
        <Panel title="قنوات الدفع اليدوي (تُعرض للعميل في صفحة المحفظة)">
          {channels ? (
            <form onSubmit={saveChannels}>
              {channels.map((c, i) => (
                <div className="channel-admin-card" key={c.key}>
                  <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
                    <b>{channelLabels[c.key] || c.key}</b>
                    <div className="form-check form-switch">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        role="switch"
                        id={`ch-${c.key}`}
                        checked={Boolean(c.active)}
                        onChange={(e) =>
                          editChannel(i, "active", e.target.checked)
                        }
                      />
                      <label
                        className="form-check-label small"
                        htmlFor={`ch-${c.key}`}
                      >
                        {c.active ? "مفعّلة" : "متوقفة"}
                      </label>
                    </div>
                  </div>
                  <div className="row g-2">
                    <div className="col-md-6">
                      <label className="form-label small">
                        الرقم / الحساب (إلزامي للتفعيل)
                      </label>
                      <input
                        aria-label="الرقم / الحساب (إلزامي للتفعيل)"
                        className="form-control"
                        value={c.number || ""}
                        onChange={(e) =>
                          editChannel(i, "number", e.target.value)
                        }
                        placeholder={
                          c.key === "bank_account"
                            ? "رقم الحساب / IBAN"
                            : "رقم المحفظة / المعرف"
                        }
                        dir="ltr"
                      />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label small">
                        اسم صاحب الحساب
                      </label>
                      <input
                        aria-label="اسم صاحب الحساب"
                        className="form-control"
                        value={c.accountName || ""}
                        onChange={(e) =>
                          editChannel(i, "accountName", e.target.value)
                        }
                      />
                    </div>
                    {c.key === "bank_account" && (
                      <div className="col-md-6">
                        <label className="form-label small">اسم البنك</label>
                        <input
                          aria-label="اسم البنك"
                          className="form-control"
                          value={c.bankName || ""}
                          onChange={(e) =>
                            editChannel(i, "bankName", e.target.value)
                          }
                        />
                      </div>
                    )}
                    <div className="col-md-6">
                      <label className="form-label small">
                        اسم معروض (اختياري)
                      </label>
                      <input
                        aria-label="اسم معروض (اختياري)"
                        className="form-control"
                        value={c.label || ""}
                        onChange={(e) =>
                          editChannel(i, "label", e.target.value)
                        }
                        placeholder={channelLabels[c.key]}
                      />
                    </div>
                    <div className="col-12">
                      <label className="form-label small">
                        تعليمات إضافية للعميل
                      </label>
                      <input
                        aria-label="تعليمات إضافية للعميل"
                        className="form-control"
                        value={c.instructions || ""}
                        onChange={(e) =>
                          editChannel(i, "instructions", e.target.value)
                        }
                        placeholder="مثال: يتحمل المرسل رسوم التحويل"
                      />
                    </div>
                  </div>
                </div>
              ))}
              <button className="btn btn-primary mt-2">حفظ قنوات الدفع</button>
              <div className="notice notice-info mt-3">
                القناة تظهر للعميل فقط إذا كانت مفعّلة وملء رقمها/حسابها — لا
                تُعرض أي بيانات وهمية. كل تعديل يُوثق في سجل التدقيق.
              </div>
            </form>
          ) : (
            <Loading />
          )}
        </Panel>
      )}

      {tab === "reconcile" && (
        <Panel title="مطابقة الأرصدة مع دفتر المعاملات (Reconciliation)">
          <div className="notice notice-info mb-3">
            تقارن الأداة رصيد كل دلو (متاح/معلق/مجمد) في كل محفظة بإجمالي حركاته
            المسجلة في الدفتر — أي اختلاف يعني خطأً في السلامة المالية يتطلب
            مراجعة فورية.
          </div>
          <button
            className="btn btn-primary mb-3"
            disabled={reconBusy}
            onClick={runReconcile}
          >
            {reconBusy ? "جاري الفحص..." : "تشغيل المطابقة الآن"}
          </button>
          {recon && (
            <>
              <div
                className={
                  recon.ok
                    ? "notice notice-success mb-3"
                    : "notice notice-error mb-3"
                }
              >
                {recon.ok
                  ? `مطابقة ناجحة — ${recon.checkedWallets} محفظة مطابقة للدفتر تمامًا (${fmt(recon.checkedAt)})`
                  : `كُشف ${recon.issues.length} اختلافًا — راجع سجل التدقيق وتواصل مع الفريق المالي`}
              </div>
              {recon.issues?.length ? (
                <div className="table-responsive">
                  <table className="table table-sm align-middle">
                    <thead>
                      <tr>
                        <th>المحفظة</th>
                        <th>الدور</th>
                        <th>الدلو</th>
                        <th>رصيد المحفظة</th>
                        <th>رصيد الدفتر</th>
                        <th>الفرق</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recon.issues.map((i, ix) => (
                        <tr key={ix}>
                          <td>
                            <small>{i.walletKey}</small>
                          </td>
                          <td>
                            <span className="role-chip">
                              {{
                                patient: "عميل",
                                laboratory: "معمل",
                                doctor: "طبيب",
                                platform: "المنصة",
                              }[i.ownerRole] || i.ownerRole}
                            </span>
                          </td>
                          <td>{bucketLabels[i.bucket] || i.bucket}</td>
                          <td>
                            <b>{egp(i.walletBalancePiast / 100)}</b>
                          </td>
                          <td>{egp(i.ledgerBalancePiast / 100)}</td>
                          <td className="text-danger">
                            <b>{egp(i.diffPiast / 100)}</b>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty text="لا توجد اختلافات — كل الأرصدة مطابقة للدفتر" />
              )}
            </>
          )}
        </Panel>
      )}

      {tab === "adjust" && (
        <Panel title="تعديل إداري موثق على رصيد محفظة">
          <form onSubmit={submitAdjustment} className="row g-3">
            <div className="col-md-5">
              <label className="form-label">معرف المستخدم (User ID)</label>
              <input
                aria-label="معرف المستخدم (User ID)"
                className="form-control"
                required
                value={adj.userId}
                onChange={(e) => setAdj({ ...adj, userId: e.target.value })}
                placeholder="يُنسخ من إدارة الحسابات"
              />
            </div>
            <div className="col-md-3">
              <label className="form-label">
                المبلغ بالجنيه (+ إضافة / − خصم)
              </label>
              <input
                aria-label="المبلغ بالجنيه (+ إضافة / − خصم)"
                className="form-control"
                type="number"
                step="0.01"
                required
                value={adj.amount}
                onChange={(e) => setAdj({ ...adj, amount: e.target.value })}
                placeholder="مثال: 250 أو -100"
              />
            </div>
            <div className="col-md-4">
              <label className="form-label">السبب الموثق (إلزامي)</label>
              <input
                aria-label="السبب الموثق (إلزامي)"
                className="form-control"
                required
                value={adj.reason}
                onChange={(e) => setAdj({ ...adj, reason: e.target.value })}
              />
            </div>
            <div className="col-12">
              <button className="btn btn-primary">تنفيذ التعديل الموثق</button>
            </div>
          </form>
          <div className="notice notice-error mt-3">
            التعديل الإداري هو الطريق الوحيد لتغيير رصيد يدويًا — يُسجل في دفتر
            المعاملات وسجل التدقيق، ولا يمكن حذف أي معاملة مالية.
          </div>
        </Panel>
      )}
    </>
  );
}

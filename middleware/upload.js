import multer from "multer";
import path from "path";
import fs from "fs";
import { readFileSignature, detectSignatureKind, verifyPdfContent } from "../utils/fileMagic.js";

const uploadDir = path.resolve("uploads");
const receiptsDir = path.join(uploadDir, "receipts");
fs.mkdirSync(receiptsDir, { recursive: true });

const safeName = (name) => String(name || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
const diskStorage = (dir) => multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, dir),
  filename: (_req, file, cb) => {
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-${safeName(file.originalname)}`);
  }
});

const allowed = ["application/pdf"];
const pdfOnly = new Error("يجب رفع التقرير بصيغة PDF فقط");
pdfOnly.status = 400;
export const uploadReport = multer({
  storage: diskStorage(uploadDir),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => allowed.includes(file.mimetype)
    ? cb(null, true) : cb(pdfOnly)
}).single("report");

/** فحص محتوى PDF الفعلي (لا النوع المعلن فقط): توقيع %PDF- + نهاية %%EOF + عناصر obj حقيقية.
 *  يمنع الملفات النصية/الصور المغيّرة الامتداد إلى pdf. يُحذف الملف المرفوض فورًا.
 *  غياب الملف مسموح (مسار التصحيح بملاحظة فقط) — الوجود إلزامي في رفع نتيجة جديدة. */
export function verifyPdfReport(req, res, next) {
  if (!req.file) return next(); // لا ملف = لا شيء لفحصه (التحكم في الوجوب داخل الـcontroller)
  const check = verifyPdfContent(req.file.path);
  if (!check.ok) {
    fs.unlink(req.file.path, () => { });
    const reasons = {
      size: "ملف الـPDF صغير جدًا أو فارغ",
      header: "الملف لا يبدأ بتوقيع PDF حقيقي (%PDF-)",
      eof: "الملف لا يحتوي على نهاية PDF صالحة (%%EOF)",
      objects: "الملف لا يحتوي على محتوى PDF فعلي (كائنات)",
      read: "تعذر قراءة الملف للتحقق من محتواه"
    };
    return res.status(400).json({ message: reasons[check.reason] || "محتوى الملف ليس PDF صالحًا" });
  }
  next();
}

/* ============ إيصال الشحن اليدوي (صورة أو PDF) ============ */
// المسموح: JPG / PNG / WEBP / PDF حتى 8MB — النوع يُفحص من محتوى الملف
// (Magic Bytes) بعد الحفظ، لا من الامتداد أو mimetype المُرسل.
const RECEIPT_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "application/pdf"]);
const receiptBadType = new Error("صورة الإيصال يجب أن تكون صورة (JPG/PNG/WEBP) أو ملف PDF");
receiptBadType.status = 400;

export const uploadReceipt = multer({
  storage: diskStorage(receiptsDir),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => RECEIPT_MIME.has(file.mimetype)
    ? cb(null, true) : cb(receiptBadType)
}).single("receipt");

/** فحص محتوى الإيصال الفعلي بعد الحفظ — يُرفض الملف المزوّر النوع ويُحذف فورًا */
export function verifyReceiptFile(req, res, next) {
  const file = req.file;
  if (!file) return res.status(400).json({ message: "ارفع صورة الإيصال" });
  const kind = detectSignatureKind(readFileSignature(file.path));
  const kindToMime = { pdf: "application/pdf", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
  if (!kind || !kindToMime[kind]) {
    fs.unlink(file.path, () => { });
    return res.status(400).json({ message: "نوع ملف الإيصال غير صالح — يجب أن تكون صورة حقيقية (JPG/PNG/WEBP) أو PDF" });
  }
  // توحيد المimetype من المحتوى الفعلي (لا نثق بما أرسله العميل)
  req.file.detectedMime = kindToMime[kind];
  next();
}

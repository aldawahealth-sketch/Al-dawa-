import fs from "fs";

/**
 * فحص محتوى الملفات (Magic Bytes) — النوع الحقيقي للملف لا الامتداد
 * ولا mimetype الذي يرسله العميل (يدّعي أي نوع بسهولة).
 * يُستخدم لملفات الإيصالات وتقارير الـPDF: نقرأ توقيع الملف من القرص
 * ونتأكد أنه يطابق النوع المعلن قبل قبوله.
 */

export function readFileSignature(filePath, length = 16) {
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(length);
    const bytes = fs.readSync(fd, buf, 0, length, 0);
    return buf.subarray(0, bytes);
  } finally {
    fs.closeSync(fd);
  }
}

export function isPdfSignature(sig) {
  return sig.length >= 5 && sig.toString("latin1").startsWith("%PDF-");
}
export function isJpegSignature(sig) {
  return sig.length >= 3 && sig[0] === 0xff && sig[1] === 0xd8 && sig[2] === 0xff;
}
export function isPngSignature(sig) {
  return sig.length >= 8 && sig[0] === 0x89 && sig[1] === 0x50 && sig[2] === 0x4e && sig[3] === 0x47 && sig[4] === 0x0d && sig[5] === 0x0a && sig[6] === 0x1a && sig[7] === 0x0a;
}
export function isWebpSignature(sig) {
  return sig.length >= 12 && sig.toString("latin1", 0, 4) === "RIFF" && sig.toString("latin1", 8, 12) === "WEBP";
}

/** نوع التوقيع الفعلي للملف: pdf / jpeg / png / webp / null */
export function detectSignatureKind(sig) {
  if (isPdfSignature(sig)) return "pdf";
  if (isJpegSignature(sig)) return "jpeg";
  if (isPngSignature(sig)) return "png";
  if (isWebpSignature(sig)) return "webp";
  return null;
}

/**
 * فحص محتوى PDF حقيقي (مش النوع بس): يبدأ بتوقيع %PDF- ويحتمل نهاية %%EOF
 * وعناصر obj فعلية — يرفع ملف نصي/صورة مغيّر الامتداد إلى pdf يُرفض هنا.
 */
export function verifyPdfContent(filePath, { minBytes = 200, tailWindow = 4096 } = {}) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < minBytes) return { ok: false, reason: "size" };
    const head = readFileSignature(filePath, 1024);
    if (!isPdfSignature(head)) return { ok: false, reason: "header" };
    const fd = fs.openSync(filePath, "r");
    try {
      const tailLen = Math.min(tailWindow, stat.size);
      const tail = Buffer.alloc(tailLen);
      fs.readSync(fd, tail, 0, tailLen, stat.size - tailLen);
      const tailText = tail.toString("latin1");
      if (!tailText.includes("%%EOF") && !head.toString("latin1").includes("%%EOF")) return { ok: false, reason: "eof" };
      // عناصر محتوى فعلية: obj واحد على الأقل في الملف (رأس أو ذيل)
      const headText = head.toString("latin1");
      if (!/\d+\s+\d+\s+obj/.test(headText) && !/\d+\s+\d+\s+obj/.test(tailText)) return { ok: false, reason: "objects" };
    } finally {
      fs.closeSync(fd);
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "read" };
  }
}

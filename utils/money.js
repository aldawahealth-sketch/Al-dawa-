// تحويل مالي دقيق: كل المبالغ داخل المحفظة تُخزن بالقروش (عدد صحيح).
// 1 جنيه = 100 قرش — حسابات صحيحة لا تعاني أخطاء الفواصل العائمة.
export const toPiast = (egp) => {
  const n = Number(egp);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100);
};
export const fromPiast = (piast) => (Number(piast) || 0) / 100;
export const fmtEGP = (piast) => `${fromPiast(piast).toLocaleString("en-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
export class InsufficientFundsError extends Error {
  constructor(message, { neededPiast, availablePiast, missingPiast } = {}) {
    super(message); this.name = "InsufficientFundsError";
    this.neededPiast = neededPiast; this.availablePiast = availablePiast; this.missingPiast = missingPiast;
  }
}
export class WalletConflictError extends Error { constructor(m) { super(m); this.name = "WalletConflictError"; } }

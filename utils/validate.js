import mongoose from "mongoose";

const ID_KEYS = ["id", "patientId", "doctorId", "slotId", "orderId", "resultId", "laboratoryId", "userId", "beneficiaryId", "reviewId"];

// رفض أي معرّف غير صالح في بارامترات المسار برسالة 400 واضحة (router.param)
// "self" قيمة محجوزة مسموحة (تمثل صاحب الحساب في مسارات المستفيدين)
export const idParam = (_req, res, next, value, name) => {
  if (ID_KEYS.includes(name) && value && value !== "self" && !mongoose.isValidObjectId(value)) {
    return res.status(400).json({ message: "معرّف غير صالح" });
  }
  next();
};

// ربط فحص المعرّفات على جميع المسارات داخل الراوتر
export const attachIdParams = (router, names = ID_KEYS) => {
  names.forEach(n => router.param(n, idParam));
};

export const escapeRegex = (s = "") => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

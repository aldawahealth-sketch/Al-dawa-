import path from "path";
import fs from "fs";
import TestResult from "../models/TestResult.js";
import LabOrder from "../models/LabOrder.js";

export async function downloadResult(req, res) {
  try {
    const result = await TestResult.findById(req.params.id);
    if (!result) return res.status(404).json({ message: "النتيجة غير موجودة" });
    const isOwner = result.patientId.equals(req.user._id);
    const isUploader = result.laboratoryId.equals(req.user._id);
    let allowed = isOwner || isUploader || req.user.role === "admin";
    if (req.user.role === "doctor") {
      // الطبيب المسؤول عن الطلب تحديدًا أو الطبيب المعيّن لحساب العميل — لا غير
      if (result.orderId) {
        const order = await LabOrder.findById(result.orderId).select("doctorId");
        if (order?.doctorId && order.doctorId.equals(req.user._id)) allowed = true;
      }
      if (!allowed) {
        const patient = await (await import("../models/User.js")).default.findById(result.patientId).select("doctorId");
        allowed = Boolean(patient?.doctorId?.equals(req.user._id));
      }
    }
    if (!allowed) return res.status(403).json({ message: "ليس لديك صلاحية لعرض هذا الملف" });
    // حماية من path traversal: يجب أن يظل المسار داخل مجلد uploads
    const uploadRoot = path.resolve("uploads");
    const filePath = path.resolve(uploadRoot, result.storedName);
    if (!filePath.startsWith(uploadRoot + path.sep)) return res.status(400).json({ message: "مسار ملف غير صالح" });
    if (!fs.existsSync(filePath)) return res.status(404).json({ message: "الملف غير موجود على الخادم" });
    if (isOwner && !result.openedAt) { result.openedAt = new Date(); await result.save(); }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(result.fileName)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile(filePath);
  } catch { res.status(500).json({ message: "تعذر عرض الملف" }); }
}

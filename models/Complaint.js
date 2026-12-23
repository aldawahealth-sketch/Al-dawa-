import mongoose from "mongoose";

// شكوى/تظلم من العميل — تديرها الإدارة (تصنيف، إسناد، حل، توثيق، دعم الاعتراض).
const schema = new mongoose.Schema({
  patientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
  name: { type: String, default: "", maxlength: 120 },
  email: { type: String, default: "", maxlength: 180 },
  category: { type: String, enum: ["service_quality", "lab_result", "billing", "other"], default: "other", index: true },
  subject: { type: String, required: true, trim: true, maxlength: 180 },
  message: { type: String, required: true, maxlength: 3000 },
  status: { type: String, enum: ["new", "assigned", "in_progress", "resolved", "escalated", "closed"], default: "new", index: true },
  assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  resolution: { type: String, default: "", maxlength: 2000 },      // قرار الحل الموثق
  resolutionNote: { type: String, default: "", maxlength: 1000 },
  resolvedAt: { type: Date, default: null },
  escalatedAt: { type: Date, default: null } // دعم الاعتراض والتظلم بعد الحل
}, { timestamps: true });

export default mongoose.model("Complaint", schema);

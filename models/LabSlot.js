import mongoose from "mongoose";

// موعد متاح ينشره المعمل لحجز الباقات.
// bookedCount عدّاد ذري يُعدَّل بـfindOneAndUpdate لضمان صحة السعة عند الحجز المتزامن،
// وclosed يوقف استقبال الحجوزات الجديدة لهذا الموعد.
const schema = new mongoose.Schema({
  laboratoryId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // YYYY-MM-DD
  time: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ }, // HH:mm
  capacity: { type: Number, default: 1, min: 1, max: 20 },
  bookedCount: { type: Number, default: 0, min: 0 }, // محجوز فعليًا (ذري)
  durationMinutes: { type: Number, default: 15, min: 5, max: 240 }, // مدة الموعد
  closed: { type: Boolean, default: false }, // إيقاف استقبال حجوزات جديدة لهذا الموعد
  note: { type: String, default: "", maxlength: 300 }
}, { timestamps: true });

schema.index({ laboratoryId: 1, date: 1, time: 1 }, { unique: true });

export default mongoose.model("LabSlot", schema);

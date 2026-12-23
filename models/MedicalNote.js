import mongoose from "mongoose";

const schema = new mongoose.Schema({
  patientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  // المستفيد الذي تخصه الملاحظة — null = صاحب الحساب نفسه
  beneficiaryId: { type: mongoose.Schema.Types.ObjectId, ref: "Beneficiary", default: null, index: true },
  doctorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  note: { type: String, required: true, maxlength: 3000 },
  followUpDate: { type: Date, default: null }
}, { timestamps: true });

export default mongoose.model("MedicalNote", schema);

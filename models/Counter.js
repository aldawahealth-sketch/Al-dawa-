import mongoose from "mongoose";

// عدّاد ذري لأرقام مرجعية متسلسلة (فواتير/إيداعات/سحوبات/معاملات).
// findOneAndUpdate بـ $inc يضمن عدم توليد نفس الرقم لطلبين متزامنين.
const schema = new mongoose.Schema({
  _id: { type: String, required: true }, // اسم العدّاد مثل invoice-2026 / deposit
  seq: { type: Number, default: 0 }
}, { versionKey: false });

export async function nextSeq(name) {
  const doc = await mongoose.model("Counter").findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return doc.seq;
}

export default mongoose.model("Counter", schema);

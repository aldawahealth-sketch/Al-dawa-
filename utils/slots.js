import LabSlot from "../models/LabSlot.js";

// تحرير مقعد موعد مرة واحدة وبأمان:
// الشرط bookedCount > 0 يمنع أن يصبح العدد سالبًا عند أي تحرير مزدوج نتيجة تزامن
// (إلغاء عميل + انتهاء مهلة تلقائي في اللحظة نفسها مثلًا).
// يعيد true إذا حُرر فعليًا.
export async function releaseSlotSeat(slotId) {
  if (!slotId) return false;
  const r = await LabSlot.updateOne(
    { _id: slotId, bookedCount: { $gt: 0 } },
    { $inc: { bookedCount: -1 } }
  );
  return r.modifiedCount === 1;
}

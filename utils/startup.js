// تجهيز قاعدة البيانات قبل استقبال الطلبات — أي فشل يرمي خطأ فيمنع التشغيل
export async function ensureIndexes(models) {
  const results = await Promise.allSettled(models.map((m) => m.init()));
  const failed = results.flatMap((r, i) => r.status === "rejected" ? [`${models[i].modelName}: ${r.reason?.message}`] : []);
  if (failed.length) throw new Error(`فشل بناء الفهارس — ${failed.join(" | ")}`);
}

export async function prepareDatabase({ models, migrate }) {
  await ensureIndexes(models);
  return migrate ? migrate() : null; // فشل الترحيل لا يُبتلع
}

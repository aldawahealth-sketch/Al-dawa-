// خطوة الدورة الجديدة: طبيب مراجع يعتمد الباقة ثم تنشرها الإدارة (عبر الـAPI)
export async function publishPlan(base, adminToken, planId) {
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, data: await r.json() };
  };
  const email = `approver${Date.now()}@test.local`;
  await call("POST", "/admin/staff", { name: "طبيب الاعتماد", email, password: "Approve123!", role: "doctor", specialty: "باطنة" }, adminToken);
  const first = (await call("POST", "/auth/login", { email, password: "Approve123!" })).data;
  const me = (await call("POST", "/auth/change-password", { currentPassword: "Approve123!", newPassword: "Approve1234!" }, first.token)).data;
  const ok = await call("PATCH", `/doctor/plans/${planId}/review`, { decision: "approve" }, me.token);
  const pub = await call("PATCH", `/admin/plans/${planId}`, { active: true }, adminToken);
  if (!ok.ok || !pub.ok) throw new Error(`publishPlan failed ${ok.status}/${pub.status}: ${ok.data.message}`);
}

// لا يحتاج قاعدة بيانات: node tests/security.test.js
import assert from "node:assert/strict";
import { paymobStatus, createGatewayCheckout } from "../utils/paymentGateway.js";
import { prepareDatabase } from "../utils/startup.js";
import { secretErrors } from "../utils/secrets.js";

const ok = { success: true, pending: false, error_occured: false, is_voided: false, is_refunded: false, is_auth: false };
assert.equal(paymobStatus(ok), "paid");
assert.equal(paymobStatus({ ...ok, pending: true }), "pending");
assert.equal(paymobStatus({ ...ok, is_auth: true }), "pending");
for (const bad of [{ success: false }, { success: "true" }, { error_occured: true }, { is_voided: true }, { is_refunded: true }, { pending: undefined }])
  assert.equal(paymobStatus({ ...ok, ...bad }), "failed", JSON.stringify(bad));

const a = "a1".repeat(32), b = "b2".repeat(32), c = "c3".repeat(32);
assert.deepEqual(secretErrors({ JWT_SECRET: a }), []);
assert.deepEqual(secretErrors({ NODE_ENV: "production", JWT_SECRET: a, COOKIE_SECRET: b, ENCRYPTION_KEY: c }), []);
for (const env of [
  {}, { JWT_SECRET: "short" }, { JWT_SECRET: "replace_this_with_a_long_random_secret" },
  { NODE_ENV: "production", JWT_SECRET: a },
  { NODE_ENV: "production", JWT_SECRET: a, COOKIE_SECRET: a, ENCRYPTION_KEY: c },
  { NODE_ENV: "production", JWT_SECRET: a, COOKIE_SECRET: b, ENCRYPTION_KEY: c, ADMIN_PASSWORD: "ChangeThisAdminPassword123!" }
]) assert.ok(secretErrors(env).length > 0, JSON.stringify(env));
// الإقلاع: فشل فهرس أو ترحيل يمنع التشغيل
const good = { modelName: "A", init: async () => {} };
const bad = { modelName: "Payment", init: async () => { throw new Error("E11000"); } };
let migrated = false;
await assert.rejects(() => prepareDatabase({ models: [good, bad], migrate: async () => { migrated = true; } }), /Payment: E11000/);
assert.equal(migrated, false);
await assert.rejects(() => prepareDatabase({ models: [good], migrate: async () => { throw new Error("migration"); } }), /migration/);
await prepareDatabase({ models: [good], migrate: null });

// Paymob: فشل حفظ رقم الطلب يمنع إصدار مفتاح الدفع
Object.assign(process.env, { PAYMENT_GATEWAY_PROVIDER: "paymob", PAYMOB_API_KEY: "k", PAYMOB_INTEGRATION_ID: "1", PAYMOB_IFRAME_ID: "2" });
const realFetch = globalThis.fetch, calls = [];
globalThis.fetch = async (url) => { calls.push(String(url)); return { ok: true, json: async () => ({ token: "t", id: 7 }) }; };
await assert.rejects(() => createGatewayCheckout({ paymentRef: "DEP-X", amountPiast: 100, onOrderCreated: async () => { throw new Error("db down"); } }), /db down/);
globalThis.fetch = realFetch;
assert.equal(calls.length, 2);
assert.ok(!calls.some((u) => u.includes("payment_keys")));
console.log("security tests passed");

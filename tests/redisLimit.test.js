// عمليتا سيرفر مستقلتان + Redis حقيقي + تعطل Redis. غياب REDIS_URL = فشل وليس تخطيًا
import assert from "node:assert/strict";
import { fork } from "child_process";
import { fileURLToPath } from "url";

if (process.argv[2] === "server") {
  const { default: express } = await import("express");
  const { rateLimit, recordFailedLogin } = await import("../utils/rateLimit.js");
  const app = express();
  app.post("/login", rateLimit("login", 15, 60000, { countFailuresOnly: true }), (req, res) => setTimeout(() => {
    if (req.query.ok) return res.sendStatus(200);
    recordFailedLogin(req); res.sendStatus(401);
  }, 50));
  app.post("/contact", rateLimit("contact", 15, 60000), (_q, res) => res.sendStatus(200));
  const s = app.listen(0, () => process.send(s.address().port));
} else {
  if (!process.env.REDIS_URL) { console.error("FAIL: REDIS_URL مطلوب"); process.exit(1); }
  const { createClient } = await import("redis");
  const admin = createClient({ url: process.env.REDIS_URL });
  await admin.connect();
  const clear = async () => { const k = await admin.keys("aldawa:rl:*"); if (k.length) await admin.del(k); };
  const kids = [];
  const start = (url) => new Promise((ok) => {
    const c = fork(fileURLToPath(import.meta.url), ["server"], { env: { ...process.env, REDIS_URL: url } });
    kids.push(c);
    c.once("message", (port) => setTimeout(() => ok(`http://127.0.0.1:${port}`), 700));
  });
  const post = async (u) => (await fetch(u, { method: "POST" })).status;
  try {
    await clear();
    const [a, b] = [await start(process.env.REDIS_URL), await start(process.env.REDIS_URL)];
    for (let i = 0; i < 20; i++) assert.equal(await post(`${i % 2 ? a : b}/login?ok=1`), 200); // الناجح لا يُحسب
    const codes = await Promise.all(Array.from({ length: 60 }, (_, i) => post(`${i % 2 ? a : b}/login`)));
    assert.equal(codes.filter((c) => c === 401).length, 15);
    assert.equal(codes.filter((c) => c === 429).length, 45);
    console.log("PASS: تزامن على سيرفرين — 15 محاولة فقط من 60");
    const down = await start("redis://127.0.0.1:1");
    assert.equal(await post(`${down}/login`), 503);
    assert.equal(await post(`${down}/contact`), 200);
    console.log("PASS: تعطل Redis — الدخول 503 والتواصل يعمل");
    await clear();
  } finally {
    kids.forEach((c) => c.kill());
    await admin.quit();
  }
}

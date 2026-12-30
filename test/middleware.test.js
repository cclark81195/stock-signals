import test from "node:test";
import assert from "node:assert/strict";
import middleware from "../middleware.js";

const get = (path, headers) => middleware(new Request("https://x.test" + path, { headers }));
const login = (password) => middleware(new Request("https://x.test/login", { method: "POST", body: new URLSearchParams({ password }) }));

test("locked when no password is set", async () => {
  delete process.env.SITE_PASSWORD;
  assert.equal((await get("/")).status, 503);
});

test("password, cookie and alert key", async () => {
  process.env.SITE_PASSWORD = "test-pass";
  process.env.ALERT_KEY = "test-key";
  assert.equal((await get("/")).status, 401);
  assert.equal((await get("/api/quotes")).status, 401);
  assert.equal((await login("nope")).status, 401);
  const ok = await login("test-pass");
  assert.equal(ok.status, 303);
  const cookie = ok.headers.get("set-cookie").split(";")[0];
  assert.equal(await get("/api/quotes", { cookie }), undefined);
  assert.equal(await get("/api/swing-signals?key=test-key"), undefined);
  assert.equal((await get("/api/quotes?key=test-key")).status, 401);
  process.env.SITE_PASSWORD = "changed";
  assert.equal((await get("/", { cookie })).status, 401);
});

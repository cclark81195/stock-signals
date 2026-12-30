// Shared-password gate for the whole site, API included (Vercel Routing Middleware).
// Environment variables (set in Vercel, never in the code):
//   SITE_PASSWORD  the password friends type. Changing it signs everyone out.
//   ALERT_KEY      optional. Lets scheduled alerts read /api/swing-signals with ?key=...
// With no SITE_PASSWORD set the site stays locked.
const COOKIE = "site_auth";
const MAX_AGE = 60 * 60 * 24 * 90;

async function sign(secret, text) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const reply = (body, status, type, extra = {}) =>
  new Response(body, { status, headers: { "Content-Type": type, "Cache-Control": "no-store", ...extra } });

const page = (message, status = 401) => reply(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Sign in</title>
<style>body{font-family:system-ui,sans-serif;background:#0b0f17;color:#e8ecf3;display:grid;place-items:center;min-height:100vh;margin:0}
form{width:min(320px,88vw);display:grid;gap:12px}input,button{font-size:16px;padding:12px;border-radius:8px;border:1px solid #334}
button{background:#d4af37;color:#111;font-weight:600}p{margin:0;color:#f88}</style></head><body>
<form method="post" action="/login"><h1>Sign in</h1>${message ? `<p>${message}</p>` : ""}
<input type="password" name="password" placeholder="Password" autocomplete="current-password" required autofocus>
<button>Enter</button></form></body></html>`, status, "text/html; charset=utf-8");

export default async function middleware(request) {
  const url = new URL(request.url);
  const password = process.env.SITE_PASSWORD;
  if (!password) return page("The site is locked: SITE_PASSWORD is not set.", 503);
  const token = await sign(password, "signed-in");

  if (url.pathname === "/login" && request.method === "POST") {
    const form = await request.formData().catch(() => null);
    const typed = String(form?.get("password") ?? "");
    if ((await sign(password, typed)) !== (await sign(password, password))) {
      await new Promise((r) => setTimeout(r, 1000));
      return page("Wrong password.");
    }
    return new Response(null, { status: 303, headers: {
      Location: "/",
      "Set-Cookie": `${COOKIE}=${token}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
    } });
  }

  const cookies = (request.headers.get("cookie") || "").split(";").map((c) => c.trim());
  if (cookies.includes(`${COOKIE}=${token}`)) return; // signed in: carry on

  const alertKey = process.env.ALERT_KEY;
  if (alertKey && url.pathname === "/api/swing-signals" && url.searchParams.get("key") === alertKey) return;

  if (url.pathname.startsWith("/api/")) return reply('{"error":"Sign in required"}', 401, "application/json");
  return page("");
}

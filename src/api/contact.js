// Contact form.
//   POST   /api/contact            anyone: send a message (emailed to the studio + saved)
//   GET    /api/contact            owner only: list saved messages (shown on /admin)
//   DELETE /api/contact?id=<id>    owner only: delete one saved message
//
// Email goes out through Cloudflare Email Routing (the SEND_EMAIL binding in
// wrangler.toml). Every message is also saved in KV, so nothing is lost if the
// email part isn't set up yet or fails.
import { EmailMessage } from "cloudflare:email";
import { isLoggedIn, sameOrigin, json } from "../_lib/auth.js";

const TO = "samspersonalstudio@gmail.com";       // must match wrangler.toml
const FROM = "website@samspersonalstudio.com";   // any address on the domain
const TOPICS = ["Classes", "Party or private event", "Events & workshops", "Something else"];
const KEEP_SECONDS = 60 * 60 * 24 * 180;         // saved messages last ~6 months
const MAX_LISTED = 200;                           // newest messages shown on /admin
const MAX_PER_HOUR = 5;                           // per visitor (IP address)

function clean(v, max) {
  return String(v == null ? "" : v).replace(/\r\n?/g, "\n").trim().slice(0, max);
}
function oneLine(v, max) {
  return clean(v, max).replace(/[\n\t]+/g, " ");
}
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ error: "Bad origin" }, { status: 403 });

  let body;
  try { body = await request.json(); } catch { return json({ error: "Bad request" }, { status: 400 }); }
  body = body || {};

  // Hidden field only bots fill in: pretend it worked.
  if (body.website) return json({ ok: true });

  const msg = {
    name: oneLine(body.name, 80),
    reply: oneLine(body.reply, 120),
    topic: TOPICS.indexOf(body.topic) !== -1 ? body.topic : "",
    message: clean(body.message, 3000),
  };
  if (!msg.name) return json({ error: "Please add your name." }, { status: 400 });
  if (!msg.reply) return json({ error: "Please add a phone number or email so we can answer you." }, { status: 400 });
  if (msg.message.length < 2) return json({ error: "Please type your message." }, { status: 400 });

  // Simple flood protection.
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const rateKey = `contact-rate:${ip}`;
  const sent = parseInt((await env.SCHEDULE_KV.get(rateKey)) || "0", 10);
  if (sent >= MAX_PER_HOUR) {
    return json({ error: "You've sent a few messages already. Please text us at (956) 533-8273." }, { status: 429 });
  }
  await env.SCHEDULE_KV.put(rateKey, String(sent + 1), { expirationTtl: 3600 });

  const now = new Date();
  const id = now.getTime() + "-" + crypto.randomUUID().slice(0, 8);
  msg.at = now.toISOString();
  msg.emailed = await sendEmail(env, id, msg);

  await env.SCHEDULE_KV.put(`msg:${id}`, JSON.stringify(msg), { expirationTtl: KEEP_SECONDS });
  return json({ ok: true });
}

export async function onRequestGet({ request, env }) {
  if (!(await isLoggedIn(request, env))) return json({ error: "Not logged in" }, { status: 401 });
  // KV lists oldest first, so read every page of names and keep the newest ones.
  let keys = [], cursor;
  do {
    const page = await env.SCHEDULE_KV.list({ prefix: "msg:", cursor });
    keys = keys.concat(page.keys).slice(-MAX_LISTED);
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  const items = await Promise.all(keys.map(async (k) => {
    const v = await env.SCHEDULE_KV.get(k.name, "json");
    return v ? Object.assign({ id: k.name.slice(4) }, v) : null;
  }));
  return json({ messages: items.filter(Boolean).sort((a, b) => (a.at < b.at ? 1 : -1)) });
}

export async function onRequestDelete({ request, env }) {
  if (!sameOrigin(request)) return json({ error: "Bad origin" }, { status: 403 });
  if (!(await isLoggedIn(request, env))) return json({ error: "Not logged in" }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!/^\d+-[0-9a-f]{8}$/.test(id)) return json({ error: "Bad id" }, { status: 400 });
  await env.SCHEDULE_KV.delete(`msg:${id}`);
  return json({ ok: true });
}

// ---- email ----
function b64(str) {
  const bytes = new TextEncoder().encode(str);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function wrap76(s) { return s.replace(/.{1,76}/g, "$&\r\n"); }
function header(text) { return "=?UTF-8?B?" + b64(text) + "?="; }

async function sendEmail(env, id, msg) {
  if (!env.SEND_EMAIL) return false; // Email Routing not connected yet: message is still saved
  try {
    const subject = "Website message from " + msg.name + (msg.topic ? " · " + msg.topic : "");
    const text = [
      "New message from the website contact form.",
      "",
      "Name: " + msg.name,
      "Phone or email: " + msg.reply,
      msg.topic ? "About: " + msg.topic : null,
      "",
      msg.message,
      "",
      "—",
      "Reply by texting or calling them, or hit Reply if they left an email.",
      "All messages are also saved on the edit page (/admin).",
    ].filter((l) => l !== null).join("\r\n");

    const lines = [
      `From: ${header("Sam's Personal Studio website")} <${FROM}>`,
      `To: <${TO}>`,
      EMAIL_RE.test(msg.reply) ? `Reply-To: <${msg.reply}>` : null,
      `Subject: ${header(subject)}`,
      `Date: ${new Date(msg.at).toUTCString().replace("GMT", "+0000")}`,
      `Message-ID: <${id}@samspersonalstudio.com>`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      wrap76(b64(text)),
    ].filter((l) => l !== null);

    await env.SEND_EMAIL.send(new EmailMessage(FROM, TO, lines.join("\r\n")));
    return true;
  } catch (err) {
    console.error("contact email failed", err);
    return false;
  }
}

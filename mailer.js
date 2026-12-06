#!/usr/bin/env node
/*
 * CM Kids school mailer for the Mac. Campaigns, content, school groups, sender
 * accounts and daily limits are all set up on the site (Admin → Mac mailer).
 * This only sends: it asks the site for the next mails of each account in
 * .env, sends them over that account's SMTP, and reports every result (with
 * the mail server's response) back to the site, where the dashboard shows it.
 *
 *   node mailer.js              keep running: send what is waiting, then check again every minute
 *   node mailer.js --once       send what is waiting now, then stop
 *   node mailer.js --check      test the connection to the site and each account's password, send nothing
 *   node mailer.js --import sent-log-booklets.json --campaign <id> --account info@calecutech.com
 *                               tell the site about mails sent before (from the old mailer's log), so they are not sent again
 */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const HERE = __dirname;
const CACHE = path.join(HERE, "cache");
const POLL_SECONDS = 60;

// ---------- settings (.env) ----------
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv(path.join(HERE, ".env"));
const env = process.env;
const SITE = String(env.MAILER_URL || "https://quiz.calecutech.com").replace(/\/+$/, "");
const TOKEN = env.MAILER_TOKEN || "";
const DELAY = Math.max(0, Number(env.DELAY ?? 3));
const ACCOUNTS = Object.keys(env)
  .map((k) => k.match(/^ACCOUNT_(\d+)_USER$/))
  .filter(Boolean)
  .sort((a, b) => Number(a[1]) - Number(b[1]))
  .map((m) => ({ user: String(env[m[0]]).trim().toLowerCase(), pass: String(env[`ACCOUNT_${m[1]}_PASS`] || "").replace(/\s+/g, "") }))
  .filter((a) => a.user);

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : "";
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

// ---------- the site ----------
async function api(route, body) {
  const res = await fetch(`${SITE}/api/mailer/${route}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw new Error("The site did not accept MAILER_TOKEN. Check it matches MAILER_TOKEN in Vercel.");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `The site answered ${res.status}.`);
  return data;
}

/** Files are downloaded once and kept in cache/. */
async function fileFor(a) {
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, crypto.createHash("sha1").update(a.url).digest("hex") + path.extname(a.filename || ""));
  if (!fs.existsSync(file)) {
    const res = await fetch(a.url);
    if (!res.ok) throw new Error(`Could not download ${a.filename} (${res.status}).`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  return { filename: a.filename, path: file };
}

// ---------- sending ----------
function transportFor(account) {
  const nodemailer = require("nodemailer");
  const port = Number(env.SMTP_PORT || 465);
  return nodemailer.createTransport({
    host: env.SMTP_HOST || "smtp.gmail.com",
    port,
    secure: port === 465,
    auth: { user: account.user, pass: account.pass },
    pool: true,
    maxConnections: 1,
    maxMessages: 100,
  });
}

const LIMIT_HIT = /quota|limit|too many|rate|454|421|550[ -]5\.4\.5|5\.7\.28/i;

/** Sends everything waiting for one account. Returns how many went out, and whether the account should stop for now. */
async function runAccount(account, transport) {
  let sent = 0;
  let failed = 0;
  for (;;) {
    const job = await api("next", { account: account.user, max: 20, bcc: true });
    if (!job.mails || job.mails.length === 0) {
      console.log(`${now()}  ${account.user}: ${job.note}`);
      return { sent, failed, stop: false };
    }
    for (const m of job.mails) {
      let result;
      try {
        const attachments = [];
        for (const a of m.attachments || []) attachments.push(await fileFor(a));
        const info = await transport.sendMail({
          from: { name: m.fromName || undefined, address: account.user },
          to: m.to,
          // A Bcc campaign: one mail To info@ with many schools in Bcc (not shown to them).
          bcc: m.bcc && m.bcc.length ? m.bcc : undefined,
          replyTo: m.replyTo,
          subject: m.subject,
          text: m.text,
          html: m.html,
          attachments,
        });
        result = { id: m.id, ok: true, response: String(info.response || "sent"), messageId: info.messageId };
        sent++;
        console.log(`${now()}  sent${m.test ? " TEST" : ""}  ${m.to}${m.bcc ? ` + ${m.bcc.length} schools in Bcc` : ""}  (${m.campaign})`);
      } catch (e) {
        if (!e.response && /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|ESOCKET|ETIMEOUT/.test(String(e.code || e.message))) {
          // No answer from the mail server (no internet?): the mail is not counted as failed; the site gives it out again later.
          console.log(`${now()}  ${account.user}: could not reach the mail server (${e.code || e.message}). Trying again in 5 minutes.`);
          return { sent, failed, stop: true, retrySoon: true };
        }
        result = { id: m.id, ok: false, response: String(e.response || e.message || e) };
        failed++;
        console.log(`${now()}  FAILED  ${m.to}  ${result.response}`);
      }
      await api("report", { account: account.user, results: [result] }).catch((e) => console.log(`  Could not report to the site: ${e.message}`));
      if (!result.ok && LIMIT_HIT.test(result.response)) {
        console.log(`${now()}  ${account.user}: the mail server says a limit is reached. This account pauses for an hour.`);
        // The rest of this batch goes back to the site after 30 minutes on its own.
        return { sent, failed, stop: true };
      }
      if (!result.ok && /535|534|Invalid login|Username and Password not accepted/i.test(result.response)) {
        console.log(`${now()}  ${account.user}: the password was not accepted. Fix ACCOUNT_..._PASS in .env and start again.`);
        return { sent, failed, stop: true, badLogin: true };
      }
      if (DELAY) await sleep(DELAY * 1000);
    }
  }
}

async function check() {
  console.log(`Site: ${SITE}`);
  for (const a of ACCOUNTS) {
    try {
      const t = transportFor(a);
      await t.verify();
      t.close();
      console.log(`  ${a.user}: password OK`);
    } catch (e) {
      console.log(`  ${a.user}: password NOT accepted (${e.message})`);
    }
  }
  // An ask with max 1 would hand out a mail; the import route answers a bad token or a bad body without changing anything.
  const res = await fetch(`${SITE}/api/mailer/import`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` }, body: "{}" });
  console.log(res.status === 401 ? "  Site: MAILER_TOKEN NOT accepted" : "  Site: connected, token OK");
}

async function importLog() {
  const file = value("--import");
  const campaignId = value("--campaign");
  const account = (value("--account") || (ACCOUNTS[0] && ACCOUNTS[0].user) || "").toLowerCase();
  if (!file || !campaignId || !account) throw new Error("Use: node mailer.js --import <sent-log.json> --campaign <campaign id from the site> --account <sender email>");
  const log = JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
  const rows = Object.entries(log)
    .map(([code, r]) => ({ code: String(code), email: String(r.email || "").toLowerCase(), at: r.at, messageId: r.id }))
    .filter((r) => /@/.test(r.email));
  let imported = 0;
  for (let i = 0; i < rows.length; i += 1000) imported += (await api("import", { account, campaignId, rows: rows.slice(i, i + 1000) })).imported;
  console.log(`Told the site about ${rows.length} earlier mails (${imported} new). Those schools will not get this campaign again.`);
}

async function main() {
  if (!TOKEN) throw new Error("Put MAILER_TOKEN in .env first (copy .env.example to .env).");
  if (flag("--import")) return importLog();
  if (ACCOUNTS.length === 0) throw new Error("Put at least one account in .env: ACCOUNT_1_USER and ACCOUNT_1_PASS.");
  for (const a of ACCOUNTS) if (!a.pass) throw new Error(`Put the app password for ${a.user} in .env (ACCOUNT_..._PASS).`);
  if (flag("--check")) return check();

  console.log(`Sending for ${ACCOUNTS.map((a) => a.user).join(", ")}. Campaigns and limits come from ${SITE}/admin/mailer. Press Ctrl+C to stop.`);
  // Heartbeat: the site shows whether the Mac mailer is running, and warns on Start/Test when it is not.
  const beat = () => api("next", { account: ACCOUNTS[0].user, max: 0 }).catch(() => {});
  beat();
  setInterval(beat, POLL_SECONDS * 1000).unref();
  // Every account sends at the same time, each on its own loop. The site hands each
  // school to one account only, so a campaign set to "All accounts" is shared between them.
  await Promise.all(ACCOUNTS.map((a) => accountLoop(a)));
}

/** One account: send what is waiting, rest after limits or errors, check again every minute. */
async function accountLoop(a) {
  const transport = transportFor(a);
  for (;;) {
    let wait = POLL_SECONDS * 1000;
    try {
      const r = await runAccount(a, transport);
      if (r.badLogin) break;
      if (r.retrySoon) wait = 5 * 60 * 1000;
      else if (r.stop) wait = 60 * 60 * 1000;
    } catch (e) {
      console.log(`${now()}  ${a.user}: ${e.message}`);
      if (/MAILER_TOKEN/.test(e.message)) throw e;
    }
    if (flag("--once")) break;
    await sleep(wait);
  }
  transport.close();
}

main().catch((e) => {
  console.error("Error: " + e.message);
  process.exit(1);
});

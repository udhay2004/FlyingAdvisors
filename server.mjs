// Production server for flyingadvisors.com on Railway.
//
// 1. Serves the built site from dist/ exactly as the old Caddyfile did: the
//    same security and cache headers, /health for Railway's health check,
//    clean URLs (/about/ -> about/index.html), no single-page-app fallback,
//    and the branded 404.html with a real 404 status.
// 2. POST /api/enquiry: emails each quote or contact form lead straight to the
//    inbox. The server sends the email itself by signing in to a normal
//    mailbox over SMTP (like an email app does): no paid service, no third
//    party. Zoho Mail (the domain's email) or a Gmail account both work.
//
// Railway variables (never put these in the code):
//   SMTP_USER   the mailbox that sends the leads, e.g. concierge@flyingadvisors.com
//   SMTP_PASS   that mailbox's app password (not the normal login password)
//   SMTP_HOST   default smtp.zoho.in (Zoho India). Gmail: smtp.gmail.com
//   SMTP_PORT   default 465 (SSL)
//   LEADS_TO    inbox(es) for leads, comma-separated. Default: concierge@flyingadvisors.com
//
// Or, instead of SMTP (Railway allows outgoing SMTP only on its Pro plan):
//   RESEND_API_KEY  a free Resend key (resend.com, 3,000 emails a month free).
//                   When set, it is used instead of SMTP.
//   LEADS_FROM      sender on the domain verified in Resend.
//                   Default: Flying Advisors Website <leads@flyingadvisors.com>
//
// Bot protection (Cloudflare Turnstile, free): create a widget for
// flyingadvisors.com in Cloudflare (Turnstile → Add widget), then set BOTH:
//   VITE_TURNSTILE_SITE_KEY  the public site key (read when the site is built)
//   TURNSTILE_SECRET_KEY     the secret key (checked here, per submission)
// With the secret set, leads without a valid "I am human" token are refused.
//
// Run locally: npm run build && npm start

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import nodemailer from 'nodemailer';

const DIST = join(fileURLToPath(new URL('.', import.meta.url)), 'dist');
const PORT = Number(process.env.PORT) || 8080;
const SMTP_USER = (process.env.SMTP_USER || '').trim();
const SMTP_PASS = (process.env.SMTP_PASS || '').replace(/\s+/g, ''); // app passwords are often shown with spaces
const SMTP_HOST = process.env.SMTP_HOST || 'smtp.zoho.in';
const SMTP_PORT = Number(process.env.SMTP_PORT) || 465;
const LEADS_TO = (process.env.LEADS_TO || 'concierge@flyingadvisors.com').split(',').map((s) => s.trim()).filter(Boolean);
const RESEND_API_KEY = (process.env.RESEND_API_KEY || '').trim();
const RESEND_API_URL = process.env.RESEND_API_URL || 'https://api.resend.com/emails';
const LEADS_FROM = process.env.LEADS_FROM || 'Flying Advisors Website <leads@flyingadvisors.com>';
const TURNSTILE_SECRET_KEY = (process.env.TURNSTILE_SECRET_KEY || '').trim();
const TURNSTILE_VERIFY_URL = process.env.TURNSTILE_VERIFY_URL || 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const EMAIL_VIA = RESEND_API_KEY ? 'Resend' : (SMTP_USER && SMTP_PASS) || process.env.SMTP_TEST === 'json' ? SMTP_HOST : '';
const EMAIL_ON = Boolean(EMAIL_VIA);

// One reusable mail connection. SMTP_TEST=json writes emails to the log instead (for tests).
const mailer =
  process.env.SMTP_TEST === 'json'
    ? nodemailer.createTransport({ jsonTransport: true })
    : nodemailer.createTransport({
        host: SMTP_HOST,
        port: SMTP_PORT,
        secure: SMTP_PORT === 465,
        auth: { user: SMTP_USER, pass: SMTP_PASS },
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 20000,
      });

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'text/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.pdf': 'application/pdf',
};
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.mjs', '.json', '.xml', '.txt', '.svg', '.webmanifest']);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Strict-Transport-Security': 'max-age=15552000',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

function cacheControl(path) {
  if (/^\/assets\/[^/]+\.(js|css|woff2?)$/.test(path)) return 'public, max-age=31536000, immutable';
  if (/^\/assets\/(photos|fleet|brand|share)\//.test(path)) return 'public, max-age=604800';
  if (!path.startsWith('/assets/')) return 'public, max-age=300';
  return null;
}

// ---------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------

async function findFile(urlPath) {
  // exact file, then path.html, then folder-level index.html (no SPA fallback)
  const candidates = [urlPath, `${urlPath}.html`, join(urlPath, 'index.html')];
  for (const candidate of candidates) {
    const full = normalize(join(DIST, candidate));
    if (full !== DIST && !full.startsWith(DIST + sep)) continue; // no escaping dist/
    if (full.split(sep).some((part) => part.startsWith('.git') || part.startsWith('.env'))) continue;
    try {
      const info = await stat(full);
      if (info.isFile()) return full;
    } catch {}
  }
  return null;
}

async function sendFile(req, res, file, status, path) {
  const ext = extname(file).toLowerCase();
  let body = await readFile(file);
  const headers = { ...SECURITY_HEADERS, 'Content-Type': TYPES[ext] || 'application/octet-stream' };
  const cache = cacheControl(path);
  if (cache) headers['Cache-Control'] = cache;
  if (COMPRESSIBLE.has(ext) && body.length > 512) {
    headers.Vary = 'Accept-Encoding';
    if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      body = gzipSync(body);
      headers['Content-Encoding'] = 'gzip';
    }
  }
  headers['Content-Length'] = body.length;
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

async function serveStatic(req, res, path) {
  const file = await findFile(path);
  if (file) return sendFile(req, res, file, 200, path);
  const notFound = join(DIST, '404.html');
  try {
    return await sendFile(req, res, notFound, 404, path);
  } catch {
    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

// ---------------------------------------------------------------------------
// Leads: POST /api/enquiry
// ---------------------------------------------------------------------------

const MAX_BODY = 32 * 1024;
const RATE_LIMIT = { windowMs: 10 * 60 * 1000, max: 8 };
const hits = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < RATE_LIMIT.windowMs);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) for (const [key, times] of hits) if (now - times[times.length - 1] > RATE_LIMIT.windowMs) hits.delete(key);
  return recent.length > RATE_LIMIT.max;
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const EMAIL_RE = /^[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[^\s@<>()"',;:]{2,}$/;
// Sent by the form but not shown as rows in the email.
const META_FIELDS = new Set(['subject', 'botcheck', 'from_name', 'access_key', 'cf-turnstile-response']);

// Cloudflare Turnstile check. Returns true when the token is valid. If
// Cloudflare itself can't be reached, the lead is let through (and logged)
// rather than lost; bots can't cause that.
async function humanCheck(token, ip) {
  if (!token) return false;
  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: TURNSTILE_SECRET_KEY, response: token, ...(ip ? { remoteip: ip } : {}) }),
      signal: AbortSignal.timeout(10000),
    });
    const result = await response.json();
    if (!result.success) console.warn('[enquiry] Turnstile rejected:', (result['error-codes'] || []).join(', '));
    return Boolean(result.success);
  } catch (error) {
    console.error('[enquiry] Turnstile check unavailable, letting the lead through:', error.message);
    return true;
  }
}

function json(res, status, data) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    // Oversized bodies are read to the end but not kept, so the client still
    // gets a clean 413 answer.
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > MAX_BODY) reject(Object.assign(new Error('Too large'), { status: 413 }));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function buildEmail(fields) {
  const rows = Object.entries(fields).filter(([key]) => !META_FIELDS.has(key));
  const name = fields.Name || 'the visitor';
  const footer = fields.Email
    ? `Sent from the form on flyingadvisors.com. Reply to this email to answer ${escapeHtml(name)} directly.`
    : 'Sent from the form on flyingadvisors.com. No email address was given: contact them on the phone / WhatsApp number above.';
  const subject = (fields.subject || 'New website enquiry').slice(0, 150);
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif;color:#1a1a18">
  <table role="presentation" style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e3dccb;border-collapse:collapse;width:100%">
    <tr><td style="padding:20px 24px;background:#0a0a09;color:#b79b62;font-size:13px;letter-spacing:3px;text-transform:uppercase">Flying Advisors · New lead</td></tr>
    <tr><td style="padding:22px 24px 6px;font-size:20px;font-weight:bold">${escapeHtml(subject)}</td></tr>
    <tr><td style="padding:6px 24px 22px"><table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px">
      ${rows.map(([key, value]) => `<tr><td style="padding:9px 12px 9px 0;border-bottom:1px solid #eee7d8;color:#6b6555;vertical-align:top;white-space:nowrap">${escapeHtml(key)}</td><td style="padding:9px 0;border-bottom:1px solid #eee7d8;white-space:pre-wrap">${escapeHtml(value)}</td></tr>`).join('')}
    </table></td></tr>
    <tr><td style="padding:14px 24px;background:#faf8f3;color:#8a8473;font-size:12px">${footer}</td></tr>
  </table></body></html>`;
  const text = `${subject}\n\n${rows.map(([key, value]) => `${key}: ${value}`).join('\n')}\n\nSent from the form on flyingadvisors.com.`;
  return { subject, html, text };
}

async function handleEnquiry(req, res) {
  const ip = String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (rateLimited(ip)) return json(res, 429, { success: false, message: 'Too many requests. Please try again in a few minutes.' });

  let fields;
  try {
    const raw = await readBody(req);
    const type = req.headers['content-type'] || '';
    const parsed = type.includes('application/json') ? JSON.parse(raw || '{}') : Object.fromEntries(new URLSearchParams(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Bad body');
    fields = {};
    for (const [key, value] of Object.entries(parsed).slice(0, 60)) {
      if (typeof value !== 'string' && typeof value !== 'number') continue;
      const clean = String(value).replace(/\r\n?/g, '\n').trim().slice(0, 4000);
      if (clean || key === 'botcheck') fields[String(key).slice(0, 80)] = clean;
    }
  } catch (error) {
    return json(res, error.status || 400, { success: false, message: 'Invalid request.' });
  }

  // Spam trap: the hidden checkbox is never ticked by people. Pretend success.
  if (fields.botcheck) return json(res, 200, { success: true });

  if (TURNSTILE_SECRET_KEY && !(await humanCheck(fields['cf-turnstile-response'], ip))) {
    return json(res, 403, { success: false, message: 'Please complete the "I am human" check and try again.' });
  }

  const visitorEmail = fields.email && EMAIL_RE.test(fields.email) ? fields.email : '';
  const contact = visitorEmail || fields['Mobile / WhatsApp'];
  if (!contact) return json(res, 400, { success: false, message: 'Please add an email address or phone number.' });

  if (!EMAIL_ON) {
    console.error('[enquiry] email is not set up (SMTP_USER + SMTP_PASS, or RESEND_API_KEY): lead not sent', JSON.stringify(fields));
    return json(res, 503, { success: false, message: 'Email is not configured.' });
  }

  const { email: _rawEmail, ...shown } = fields;
  if (visitorEmail) shown.Email = visitorEmail;
  const { subject, html, text } = buildEmail(shown);
  try {
    if (RESEND_API_KEY) {
      const response = await fetch(RESEND_API_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: LEADS_FROM, to: LEADS_TO, subject, html, text, ...(visitorEmail ? { reply_to: visitorEmail } : {}) }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw Object.assign(new Error(await response.text().catch(() => '')), { responseCode: response.status });
      console.log(`[enquiry] sent "${subject}" to ${LEADS_TO.join(', ')} via Resend`);
      return json(res, 200, { success: true });
    }
    const info = await mailer.sendMail({
      // Zoho and Gmail only send as the signed-in mailbox.
      from: { name: 'Flying Advisors Website', address: SMTP_USER || 'test@localhost' },
      to: LEADS_TO,
      subject,
      html,
      text,
      ...(visitorEmail ? { replyTo: visitorEmail } : {}),
    });
    if (process.env.SMTP_TEST === 'json') console.log('[enquiry:test]', info.message);
    console.log(`[enquiry] sent "${subject}" to ${LEADS_TO.join(', ')}`);
    return json(res, 200, { success: true });
  } catch (error) {
    console.error(`[enquiry] email failed (${error.code || ''} ${error.responseCode || ''}): ${error.message}`, JSON.stringify(fields));
    return json(res, 502, { success: false, message: 'Could not send right now.' });
  }
}

// ---------------------------------------------------------------------------

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    let path;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return serveStatic(req, res, '/__bad__');
    }

    if (path === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      return res.end('OK');
    }

    if (path === '/api/enquiry') {
      if (req.method === 'POST') return await handleEnquiry(req, res);
      res.setHeader('Allow', 'POST');
      return json(res, 405, { success: false, message: 'Method not allowed.' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'GET, HEAD' });
      return res.end();
    }

    return await serveStatic(req, res, path);
  } catch (error) {
    console.error('[server]', error);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Server error');
  }
});

server.listen(PORT, () => {
  console.log(`flyingadvisors.com listening on :${PORT} (email ${EMAIL_ON ? `on via ${EMAIL_VIA}` : 'OFF: set SMTP_USER + SMTP_PASS, or RESEND_API_KEY'}, leads to ${LEADS_TO.join(', ')}, bot check ${TURNSTILE_SECRET_KEY ? 'on' : 'off'})`);
});

// إرسال البريد عبر SMTP بلا مكتبات: TLS مباشر (465) أو STARTTLS (587)، ودخول AUTH LOGIN.
import net from 'node:net';
import tls from 'node:tls';
import { randomUUID } from 'node:crypto';

const b64 = s => Buffer.from(String(s), 'utf8').toString('base64');
const encWord = s => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`;
const wrap = s => s.replace(/.{1,76}/g, '$&\r\n');
export const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]+\.[a-z]{2,}$/i;

export function buildMime({ from, fromName, to, subject, text, attachment, replyTo, inReplyTo }) {
  const boundary = 'sntr-' + randomUUID();
  const domain = (from.split('@')[1] || 'saintra.local').replace(/[^a-z0-9.-]/gi, '');
  const head = [
    `From: ${fromName ? `${encWord(fromName)} <${from}>` : from}`, `To: <${to}>`, `Subject: ${encWord(subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${randomUUID()}@${domain}>`, 'MIME-Version: 1.0'
  ];
  if (replyTo) head.push(`Reply-To: <${replyTo}>`);
  if (inReplyTo) head.push(`In-Reply-To: ${inReplyTo}`);
  const textPart = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(b64(text))].join('\r\n');
  if (!attachment) return [...head, textPart].join('\r\n');
  const fname = attachment.name;
  return [...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, '', `--${boundary}`, textPart,
    `--${boundary}`, `Content-Type: ${attachment.mime}; name="${encWord(fname)}"`, `Content-Disposition: attachment; filename="${encWord(fname)}"`, 'Content-Transfer-Encoding: base64', '',
    wrap(attachment.data.toString('base64')), `--${boundary}--`, ''].join('\r\n');
}

export function smtpConfigured(c) { return !!(c && c.host && c.from); }

export async function sendMail(cfg, msg) {
  const secure = cfg.secure || (Number(cfg.port) === 465 ? 'tls' : 'starttls');
  let sock = secure === 'tls' ? tls.connect({ host: cfg.host, port: Number(cfg.port) || 465, servername: cfg.host }) : net.connect({ host: cfg.host, port: Number(cfg.port) || 587 });
  sock.setTimeout(20000);
  let buf = '', waiter = null;
  const attach = s => { s.on('data', d => { buf += d.toString('utf8'); pump(); }); s.on('error', e => waiter && waiter.rej(e)); s.on('timeout', () => { waiter && waiter.rej(new Error('انتهت مهلة خادم البريد')); s.destroy(); }); };
  function pump() {
    if (!waiter) return;
    const lines = buf.split('\r\n'); // رد كامل: آخر سطر فيه "رمز مسافة"
    for (let i = 0; i < lines.length - 1; i++) if (/^\d{3} /.test(lines[i])) { const resp = lines.slice(0, i + 1).join('\n'); buf = lines.slice(i + 1).join('\r\n'); const w = waiter; waiter = null; w.res(resp); return; }
  }
  const read = () => new Promise((res, rej) => { waiter = { res, rej }; pump(); });
  const cmd = async (line, ok = /^[23]/) => { if (line !== null) sock.write(line + '\r\n'); const r = await read(); if (!ok.test(r)) throw new Error('خادم البريد رفض: ' + r.split('\n').pop()); return r; };
  attach(sock);
  try {
    await cmd(null);
    const host = 'saintra';
    let ehlo = await cmd('EHLO ' + host);
    if (secure === 'starttls') {
      if (!/STARTTLS/i.test(ehlo)) throw new Error('خادم البريد لا يدعم STARTTLS');
      await cmd('STARTTLS');
      sock.removeAllListeners('data');
      sock = tls.connect({ socket: sock, servername: cfg.host }); attach(sock);
      await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
      ehlo = await cmd('EHLO ' + host);
    }
    if (cfg.user) { await cmd('AUTH LOGIN', /^334/); await cmd(b64(cfg.user), /^334/); await cmd(b64(cfg.pass || ''), /^235/); }
    await cmd(`MAIL FROM:<${msg.from}>`);
    await cmd(`RCPT TO:<${msg.to}>`);
    await cmd('DATA', /^354/);
    const data = buildMime(msg).replace(/\r\n\./g, '\r\n..');
    await cmd(data + '\r\n.');
    sock.write('QUIT\r\n'); sock.end();
  } catch (e) { sock.destroy(); throw e; }
}

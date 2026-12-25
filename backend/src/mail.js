import net from 'node:net';
import tls from 'node:tls';
import nodemailer from 'nodemailer';

export const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]+\.[a-z]{2,}$/i;
export const SEND_DEADLINE_MS = 45000;
export function smtpConfigured(c) { return !!(c && c.host && EMAIL_RE.test(c.from || '') && (!!c.user === !!c.pass) && (!c.secure || ['tls', 'starttls', 'none'].includes(c.secure))); }

// A deadline destroys the underlying socket, including a STARTTLS-upgraded socket.
// A timeout or disconnect is uncertain; a positive SMTP acceptance is not delivery.
export async function sendMail(cfg, msg) {
  const mode = cfg.secure || (Number(cfg.port) === 465 ? 'tls' : 'starttls');
  const port = Number(cfg.port) || (mode === 'tls' ? 465 : 587);
  let socket, expired = false, timer;
  const transport = nodemailer.createTransport({
    host: cfg.host, port, secure: mode === 'tls', requireTLS: mode === 'starttls',
    ignoreTLS: mode === 'none', pool: false, auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000, dnsTimeout: 10000,
    disableFileAccess: true, disableUrlAccess: true,
    getSocket(_options, callback) {
      if (expired) return callback(new Error('SMTP deadline expired'));
      let ready = false;
      socket = mode === 'tls' ? tls.connect({ host: cfg.host, port, servername: cfg.host, rejectUnauthorized: true, minVersion: 'TLSv1.2' }) : net.connect({ host: cfg.host, port });
      socket.once(mode === 'tls' ? 'secureConnect' : 'connect', () => { if (ready) return; ready = true; if (expired) { socket.destroy(); callback(new Error('SMTP deadline expired')); } else callback(null, { connection: socket, secured: mode === 'tls' }); });
      socket.once('error', error => { if (!ready) { ready = true; callback(error); } });
    }
  });
  try {
    const message = { from: { name: msg.fromName || '', address: msg.from }, to: msg.to, subject: msg.subject, text: msg.text, messageId: msg.messageId,
      attachments: msg.attachment ? [{ filename: msg.attachment.name, content: msg.attachment.data, contentType: msg.attachment.mime }] : [], disableFileAccess: true, disableUrlAccess: true };
    const deadline = new Promise((_, reject) => { timer = setTimeout(() => { expired = true; socket?.destroy(); transport.close(); reject(new Error('SMTP deadline expired')); }, SEND_DEADLINE_MS); });
    const info = await Promise.race([transport.sendMail(message), deadline]);
    const accepted = (info.accepted || []).some(x => String(x).toLowerCase() === msg.to.toLowerCase());
    return accepted && !(info.rejected || []).length ? { state: 'sent', code: '' } : { state: 'failed', code: 'SMTP_REJECTED' };
  } catch (error) {
    if (error?.code === 'EAUTH' || (Number(error?.responseCode) >= 400 && Number(error?.responseCode) <= 599)) return { state: 'failed', code: 'SMTP_REJECTED' };
    return { state: 'uncertain', code: 'SMTP_UNCERTAIN' };
  } finally { clearTimeout(timer); socket?.destroy(); transport.close(); }
}

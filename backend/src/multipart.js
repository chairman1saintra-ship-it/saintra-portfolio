// قراءة طلبات multipart/form-data (نموذج فيه ملف) بلا مكتبات خارجية.
export async function readMultipart(req, { maxBytes }) {
  const m = String(req.headers['content-type'] || '').match(/^multipart\/form-data;.*boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!m) return null;
  const boundary = Buffer.from('--' + (m[1] || m[2]).trim());
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > maxBytes) { const e = new Error('too_large'); e.code = 'too_large'; throw e; } chunks.push(c); }
  const buf = Buffer.concat(chunks), fields = {}, files = [];
  let pos = buf.indexOf(boundary);
  while (pos !== -1) {
    const start = pos + boundary.length;
    if (buf.slice(start, start + 2).toString() === '--') break;
    const headEnd = buf.indexOf('\r\n\r\n', start); if (headEnd === -1) break;
    const head = buf.slice(start + 2, headEnd).toString('utf8');
    const next = buf.indexOf(boundary, headEnd + 4); if (next === -1) break;
    const data = buf.slice(headEnd + 4, next - 2); // بلا \r\n الأخير
    const name = (head.match(/name="([^"]*)"/i) || [])[1];
    const fn = head.match(/filename\*?=(?:UTF-8'')?"?([^";\r\n]*)"?/i);
    const type = (head.match(/content-type:\s*([^\r\n;]+)/i) || [])[1] || 'application/octet-stream';
    if (name) {
      if (fn) { let f = fn[1]; try { f = decodeURIComponent(f); } catch {} if (f || data.length) files.push({ field: name, filename: f, type: type.trim().toLowerCase(), data }); }
      else fields[name] = data.toString('utf8');
    }
    pos = next;
  }
  return { fields, files };
}

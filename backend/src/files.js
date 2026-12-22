// المرفقات: الأنواع المسموحة، والتحقق من محتوى الملف، والحفظ خارج مجلد الموقع.
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, extname } from 'node:path';
import { randomUUID } from 'node:crypto';

export const MAX_FILE = 10 * 1024 * 1024; // 10 ميغابايت
const TYPES = {
  '.pdf': ['application/pdf', 'pdf'],
  '.doc': ['application/msword', 'ole'], '.xls': ['application/vnd.ms-excel', 'ole'], '.ppt': ['application/vnd.ms-powerpoint', 'ole'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'zip'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'zip'],
  '.pptx': ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'zip'],
  '.png': ['image/png', 'png'], '.jpg': ['image/jpeg', 'jpg'], '.jpeg': ['image/jpeg', 'jpg'], '.webp': ['image/webp', 'webp'], '.gif': ['image/gif', 'gif'], '.heic': ['image/heic', 'heic']
};
export const ACCEPT = Object.keys(TYPES).join(',');
const MAGIC = {
  pdf: b => b.slice(0, 5).toString() === '%PDF-',
  zip: b => b[0] === 0x50 && b[1] === 0x4b,
  ole: b => b.slice(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
  png: b => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  jpg: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  webp: b => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP',
  gif: b => b.slice(0, 4).toString() === 'GIF8',
  heic: b => b.slice(4, 8).toString() === 'ftyp'
};
const cleanName = n => String(n || 'ملف').replace(/[\\/\u0000-\u001f"<>|:*?]/g, '_').slice(-120) || 'ملف';

export function checkFile(f) {
  const ext = extname(f.filename || '').toLowerCase(), t = TYPES[ext];
  if (!t) return { error: 'نوع الملف غير مسموح. المسموح: وورد، PDF، إكسل، باوربوينت، والصور.' };
  if (!f.data.length) return { error: 'الملف فارغ' };
  if (f.data.length > MAX_FILE) return { error: 'حجم الملف أكبر من 10 ميغابايت' };
  if (!MAGIC[t[1]](f.data)) return { error: 'محتوى الملف لا يطابق نوعه' };
  return { value: { name: cleanName(f.filename), mime: t[0], data: f.data } };
}
export function fileStore(dir) {
  mkdirSync(dir, { recursive: true });
  const path = id => join(dir, id.replace(/[^a-f0-9-]/gi, ''));
  return {
    save(db, f) { const id = randomUUID(); writeFileSync(path(id), f.data); db.run('INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)', id, f.name, f.mime, f.data.length, new Date().toISOString()); return id; },
    read(id) { const p = path(id); return existsSync(p) ? readFileSync(p) : null; },
    remove(id) { try { rmSync(path(id)); } catch {} }
  };
}

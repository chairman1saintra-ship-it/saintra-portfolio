import { FUNCTIONAL_MESSAGE_KEYS } from './functional-messages.js';

// يبني من قاعدة البيانات الملف نفسه الذي تصدّره اللوحة (content.js) ويقرؤه الموقع.
export function buildContent(doc, projects, services, { apiUrl = '' } = {}) {
  doc = doc || {};
  const ar = {}, i18n = {}, put = (a, e) => { if (a && e) i18n[a] = e; };
  for (const [k, v] of Object.entries(doc.texts || {})) { if (FUNCTIONAL_MESSAGE_KEYS.has(k)) continue; const a = (v.ar || '').trim(), e = (v.en || '').trim(); if (a && a !== k) ar[k] = a; if (e) { put(k, e); if (!k.startsWith('home:contact-cta:') && !k.startsWith('legal:')) put(a || k, e); } }
  const out = { version: 2, generated: new Date().toISOString(), ar, i18n, nums: { ...(doc.nums || {}) } };
  { const used = new Set(); out.projects = projects.map(p => { put(p.name, p.name_en); put(p.kind, p.kind_en); put(p.desc, p.desc_en); const d = p.details || {}; if (d.long) put(d.long, d.long_en);
    let slug = String(p.name_en || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || String(p.id || '').slice(0, 8) || 'p'; while (used.has(slug)) slug += '-2'; used.add(slug);
    return { id: p.id, ...(p.created_at ? { created_at: p.created_at } : {}), slug, name: p.name, kind: p.kind, desc: p.desc, status: p.status, cat: p.cat, price: p.price, logo: p.logo || '', details: { long: d.long || '', year: d.year || '', tech: d.tech || [], gallery: d.gallery || [], links: d.links || {} } }; }); }
  out.products = out.projects; // Compatibility with older exported sites.
  out.services = services.map(s => { put(s.name, s.name_en); put(s.desc, s.desc_en); return { id: s.id, ...(s.created_at ? { created_at: s.created_at } : {}), orig: s.orig || s.name, name: s.name, desc: s.desc, price: s.price }; });
  out.departments = (doc.departments || []).map(d => { put(d.ar, d.en); return d.ar; });
  out.faq = (doc.faq || []).map(f => { put(f.group, f.group_en); put(f.q, f.q_en); put(f.a, f.a_en); return { page: f.page, group: f.group, q: f.q, a: f.a }; });
  const s = doc.settings || {};
  out.settings = { certificateImage: s.certificateImage || '', verificationUrl: s.verificationUrl || '', chamberUrl: s.chamberUrl || '', whatsapp: s.whatsapp || '', phone: s.phone || '', email: s.email || '', hours: s.hours || '', facebook: s.facebook || '', linkedin: s.linkedin || '', instagram: s.instagram || '', defaultTheme: s.defaultTheme || 'dark', apiUrl: s.apiPublic || apiUrl };
  return out;
}

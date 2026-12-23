// التحقق من المدخلات. كل دالة ترجع { value } أو { error } برسالة عربية واضحة.
const str = v => (typeof v === 'string' ? v : v == null ? '' : String(v)).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
export const PROJECT_STATUS = ['live', 'prep', 'dev', 'soon', 'later'];
export const ORDER_STATUS = ['new', 'progress', 'done', 'cancel'];
export const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;

function items(list) {
  if (!Array.isArray(list) || !list.length) return { error: 'السلة فارغة' };
  if (list.length > 50) return { error: 'عدد العناصر كبير جدًا' };
  const out = [];
  for (const it of list) {
    const name = str(it && it.name), kind = str(it && it.kind), qty = Number((it && it.qty) ?? 1);
    if (!name || name.length > 160) return { error: 'اسم عنصر غير صالح' };
    if (kind.length > 120) return { error: 'نوع عنصر غير صالح' };
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) return { error: 'الكمية بين 1 و99' };
    out.push({ name, kind, qty });
  }
  return { value: out };
}

export function orderInput(b, { admin = false } = {}) {
  b = b || {};
  const customer = str(b.customer ?? b.name), phone = str(b.phone), notes = str(b.notes);
  if (customer.length < 2 || customer.length > 80) return { error: 'اكتب الاسم الكامل' };
  if (!admin || phone) { if (!PHONE_RE.test(phone)) return { error: 'رقم الهاتف غير صالح' }; }
  if (notes.length > 500) return { error: 'الملاحظات أطول من 500 حرف' };
  const it = items(b.items); if (it.error && !(admin && b.items === undefined)) return it;
  const lang = b.lang === 'en' ? 'en' : 'ar';
  const v = { customer, phone, notes, items: it.value || [], lang };
  if (admin) {
    if (b.status !== undefined) { if (!ORDER_STATUS.includes(b.status)) return { error: 'حالة غير معروفة' }; v.status = b.status; }
    if (b.created_at) { const d = new Date(b.created_at); if (isNaN(d)) return { error: 'تاريخ غير صالح' }; v.created_at = d.toISOString(); }
  }
  return { value: v };
}

export function orderPatch(b) {
  b = b || {}; const v = {};
  if (b.status !== undefined) { if (!ORDER_STATUS.includes(b.status)) return { error: 'حالة غير معروفة' }; v.status = b.status; }
  if (b.notes !== undefined) { const n = str(b.notes); if (n.length > 2000) return { error: 'الملاحظات طويلة' }; v.notes = n; }
  if (b.customer !== undefined) { const c = str(b.customer); if (c.length < 2 || c.length > 80) return { error: 'اكتب الاسم الكامل' }; v.customer = c; }
  if (b.phone !== undefined) { const p = str(b.phone); if (p && !PHONE_RE.test(p)) return { error: 'رقم الهاتف غير صالح' }; v.phone = p; }
  if (b.items !== undefined) { const it = items(b.items); if (it.error) return it; v.items = it.value; }
  if (b.created_at) { const d = new Date(b.created_at); if (!isNaN(d)) v.created_at = d.toISOString(); }
  if (!Object.keys(v).length) return { error: 'لا يوجد ما يُحدَّث' };
  return { value: v };
}

// صورة المعرض: صورة مرفوعة على الخادم (/media/…) أو رابط https أو صورة مضمّنة صغيرة (وضع المعاينة)
const IMG_OK = u => /^\/media\/[a-f0-9-]{36}$/.test(u) || /^https:\/\/\S{1,500}$/.test(u) || (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(u) && u.length <= 450000);
const URL_OK = u => !u || /^https:\/\/[^\s<>"']{3,500}$/.test(u);
export function projectDetails(d) {
  d = d && typeof d === 'object' && !Array.isArray(d) ? d : {};
  const long = str(d.long), long_en = str(d.long_en), year = str(d.year);
  if (long.length > 8000 || long_en.length > 8000) return { error: 'الوصف الكامل أطول من 8000 حرف' };
  if (year && !/^(19|20)\d{2}$/.test(year)) return { error: 'السنة يجب أن تكون أربعة أرقام، مثل 2026' };
  const tech = (Array.isArray(d.tech) ? d.tech : String(d.tech || '').split(/[,،]/)).map(x => str(x)).filter(Boolean);
  if (tech.length > 20 || tech.some(t => t.length > 40)) return { error: 'التقنيات: حتى 20 تقنية، وكل واحدة حتى 40 حرفًا' };
  const gallery = (Array.isArray(d.gallery) ? d.gallery : []).map(x => str(x)).filter(Boolean);
  if (gallery.length > 12) return { error: 'معرض الصور: حتى 12 صورة' };
  if (gallery.some(u => !IMG_OK(u))) return { error: 'صورة غير صالحة في معرض الصور' };
  const L = d.links && typeof d.links === 'object' ? d.links : {}, links = {};
  for (const k of ['web', 'play', 'appstore', 'apk']) { const u = str(L[k]); if (!URL_OK(u)) return { error: 'الرابط يجب أن يبدأ بـ https://' }; if (u) links[k] = u; }
  return { value: { long, long_en, year, tech: [...new Set(tech)], gallery, links } };
}
const lim = (s, n, label) => s.length > n ? `${label} أطول من ${n} حرف` : null;
export function projectInput(b) {
  b = b || {};
  const logo = str(b.logo);
  // الشعار صورة صغيرة (تصغّرها اللوحة) أو رابط https
  if (logo && !(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo) && logo.length <= 200000) && !/^https:\/\/\S{1,500}$/.test(logo)) return { error: 'الشعار يجب أن يكون صورة PNG أو JPG أو WebP أصغر من 150 كيلوبايت' };
  const v = { logo, name: str(b.name), name_en: str(b.name_en), kind: str(b.kind), kind_en: str(b.kind_en), description: str(b.desc ?? b.description), description_en: str(b.desc_en ?? b.description_en), status: str(b.status) || 'dev', cat: str(b.cat) || 'trade', price: str(b.price) };
  if (!v.name) return { error: 'اسم المشروع مطلوب' };
  const d = projectDetails(b.details); if (d.error) return d; v.details = JSON.stringify(d.value);
  if (!PROJECT_STATUS.includes(v.status)) return { error: 'حالة المشروع غير معروفة' };
  if (!/^[a-z0-9_-]{1,32}$/.test(v.cat)) return { error: 'القطاع غير صالح' };
  const e = lim(v.name, 120, 'الاسم') || lim(v.name_en, 120, 'الاسم') || lim(v.kind, 120, 'النوع') || lim(v.kind_en, 120, 'النوع') || lim(v.description, 2000, 'الوصف') || lim(v.description_en, 2000, 'الوصف') || lim(v.price, 60, 'السعر');
  return e ? { error: e } : { value: v };
}
export function serviceInput(b) {
  b = b || {};
  const v = { orig: str(b.orig) || str(b.name), name: str(b.name), name_en: str(b.name_en), description: str(b.desc ?? b.description), description_en: str(b.desc_en ?? b.description_en), price: str(b.price) };
  if (!v.name) return { error: 'اسم الخدمة مطلوب' };
  const e = lim(v.name, 120, 'الاسم') || lim(v.name_en, 120, 'الاسم') || lim(v.description, 2000, 'الوصف') || lim(v.description_en, 2000, 'الوصف') || lim(v.price, 60, 'السعر');
  return e ? { error: e } : { value: v };
}

export function applicationInput(b) {
  b = b || {};
  const name = str(b.name), phone = str(b.phone), dept = str(b.dept), notes = str(b.notes), status = str(b.status) || 'new';
  const date = str(b.date) || new Date().toISOString().slice(0, 10);
  if (!name || name.length > 120) return { error: 'اسم المتقدّم غير صالح' };
  if (phone && !PHONE_RE.test(phone)) return { error: 'رقم الهاتف غير صالح' };
  if (dept.length > 120 || notes.length > 2000) return { error: 'القسم أو الملاحظات أطول من المسموح' };
  if (!['new', 'progress', 'done', 'rej'].includes(status)) return { error: 'حالة طلب التوظيف غير معروفة' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return { error: 'تاريخ غير صالح' };
  return { value: { date, name, phone, dept, status, notes } };
}

// مستند المحتوى الذي تحفظه اللوحة
export function contentInput(b) {
  b = b || {};
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
  const v = {};
  if (b.texts !== undefined) {
    if (!isObj(b.texts)) return { error: 'texts غير صالح' };
    v.texts = {};
    for (const [k, t] of Object.entries(b.texts)) { if (!isObj(t) || k.length > 3000) return { error: 'نص غير صالح' }; const ar = str(t.ar), en = str(t.en); if (ar.length > 5000 || en.length > 5000) return { error: 'نص طويل جدًا' }; v.texts[k] = { ar, en }; }
  }
  if (b.nums !== undefined) {
    if (!isObj(b.nums)) return { error: 'nums غير صالح' };
    v.nums = {}; for (const [k, n] of Object.entries(b.nums)) { const s = str(n); if (!/^[a-z]+:\d+$/.test(k) || s.length > 12) return { error: 'رقم غير صالح' }; v.nums[k] = s; }
  }
  if (b.departments !== undefined) {
    if (!Array.isArray(b.departments) || b.departments.length > 50) return { error: 'الأقسام غير صالحة' };
    v.departments = b.departments.map(d => ({ id: str(d.id) || Math.random().toString(36).slice(2, 10), ar: str(d.ar), en: str(d.en) })).filter(d => d.ar);
  }
  if (b.faq !== undefined) {
    if (!Array.isArray(b.faq) || b.faq.length > 200) return { error: 'الأسئلة غير صالحة' };
    v.faq = b.faq.map(f => ({ id: str(f.id) || Math.random().toString(36).slice(2, 10), page: str(f.page), group: str(f.group), group_en: str(f.group_en), q: str(f.q), q_en: str(f.q_en), a: str(f.a), a_en: str(f.a_en) })).filter(f => f.q && f.a);
  }
  if (b.settings !== undefined) {
    if (!isObj(b.settings)) return { error: 'الإعدادات غير صالحة' };
    const keys = ['company', 'whatsapp', 'phone', 'email', 'hours', 'priceLabel', 'defaultTheme', 'apiPublic', 'facebook', 'linkedin', 'instagram', 'mailFrom', 'mailFromName', 'siteUrl'];
    v.settings = {}; for (const k of keys) if (b.settings[k] !== undefined) { const s = str(b.settings[k]); if (s.length > 300) return { error: 'قيمة إعداد طويلة' }; v.settings[k] = s; }
    if (v.settings.mailFrom && !/^[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]+\.[a-z]{2,}$/i.test(v.settings.mailFrom)) return { error: 'بريد المرسل غير صالح' };
    for (const k of ['facebook', 'linkedin', 'instagram', 'apiPublic', 'siteUrl']) if (v.settings[k] && !/^https?:\/\/\S+$/.test(v.settings[k])) return { error: 'رابط غير صالح: ' + k };
  }
  return { value: v };
}

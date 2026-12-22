# خادم ساينترا

© فاضل كنجو. جميع الحقوق محفوظة. يُمنع استخدامه أو تعديله أو نسخه أو نشره إلا بإذن وتصريح مكتوب منه عبر بريده fadel.kanjo@icloud.com.

خادم واحد يقدّم الموقع ولوحة التحكم، ويحفظ المنتجات والخدمات ونصوص الموقع (عربي وإنجليزي) وطلبات السلة في قاعدة بيانات.
مكتوب بـ Node.js وحده، بلا مكتبات خارجية، وقاعدة البيانات SQLite المدمجة في Node.

## المتطلبات
- Node.js الإصدار 22.13 أو أحدث (يفضّل 24).

## التشغيل على جهازك
1. افتح الطرفية داخل مجلد `backend`.
2. انسخ ملف الإعدادات: `cp .env.example .env`
3. افتح `.env` واكتب:
   - `JWT_SECRET`: نص عشوائي طويل. يولَّد بهذا الأمر:
     `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
   - `ADMIN_USERNAME` و`ADMIN_PASSWORD`: حساب المدير الأول (كلمة المرور 10 أحرف على الأقل).
4. شغّل: `npm start`
5. افتح:
   - الموقع: http://localhost:8787/
   - لوحة التحكم: http://localhost:8787/dashboard/ ثم من «الإعدادات والتصدير» سجّل الدخول، ورابط الخادم http://localhost:8787

عند أول دخول للوحة على خادم جديد ترفع اللوحة بياناتها إليه تلقائيًا. بعدها كل تعديل في اللوحة يُحفظ في قاعدة البيانات، والموقع يقرأ المحتوى من الخادم مباشرة عبر `/content.js`، وطلبات السلة تصل إلى قسم «الطلبات».

## الاختبارات
`npm test`

## الواجهة (API)
عام:
- `GET /api/health`
- `GET /api/products` و`GET /api/services`
- `GET /api/content` و`GET /content.js`: محتوى الموقع بالشكل نفسه الذي تصدّره اللوحة
- `POST /api/orders`: طلب من سلة الموقع `{ name, phone, notes, lang, items: [{ name, kind, qty }] }`، بحدّ 5 طلبات لكل زائر كل 10 دقائق

الدخول:
- `POST /api/auth/login` `{ username, password }` ← `{ token }` (بحدّ 10 محاولات كل 15 دقيقة)
- `GET /api/auth/me` و`POST /api/auth/password` `{ current, next }`

للمدير (ترويسة `Authorization: Bearer <token>`):
- `GET` و`PUT /api/admin/content`
- `GET`، `POST /api/admin/products`، و`PUT`، `DELETE /api/admin/products/:id` (والمثل لـ `services`)
- `GET /api/admin/orders?status=new`، `POST /api/admin/orders`، `PATCH /api/admin/orders/:id` `{ status }`، `DELETE /api/admin/orders/:id`
- حالات الطلب: `new` جديد، `progress` قيد المعالجة، `done` مكتمل، `cancel` ملغى

## الحماية
- كلمات المرور مخزّنة بـ scrypt، والجلسات رموز موقّعة تنتهي بعد 12 ساعة.
- التحقق من كل المدخلات، وحدّ لعدد الطلبات ومحاولات الدخول، وحقل مخفي يوقف الروبوتات.
- CORS مغلق افتراضيًا. إن كان الموقع على نطاق آخر أضفه في `CORS_ORIGINS`.
- لا ترفع ملف `.env` ولا مجلد `data` إلى GitHub.

## الانتقال إلى PostgreSQL لاحقًا
كل الوصول لقاعدة البيانات في `src/db.js` بصيغة SQL قياسية، والجداول في `migrations/001_init.sql`. للانتقال تُبدَّل طبقة `db.js` بمكتبة PostgreSQL، وتُغيَّر `INTEGER PRIMARY KEY AUTOINCREMENT` إلى `SERIAL`.

## النشر على خادم
لم يُرفع شيء على أي استضافة. عند النشر: شغّل الخادم خلف Nginx مع HTTPS، واضبط `TRUST_PROXY=1` و`PUBLIC_API_URL` و`CORS_ORIGINS`، وخذ نسخة احتياطية دورية من ملف قاعدة البيانات.

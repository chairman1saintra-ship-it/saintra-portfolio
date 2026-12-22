#!/bin/bash
# تشغيل موقع ساينترا ولوحة التحكم على جهازك. © فاضل كنجو. جميع الحقوق محفوظة.
cd "$(dirname "$0")/backend" || exit 1
if ! command -v node >/dev/null 2>&1; then echo "ثبّت Node.js الإصدار 22.13 أو أحدث من https://nodejs.org ثم شغّل هذا الملف من جديد."; read -p "اضغط Enter للإغلاق"; exit 1; fi
if [ ! -f .env ]; then
  cp .env.example .env
  SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")
  sed -i '' "s|^JWT_SECRET=.*|JWT_SECRET=$SECRET|" .env
  echo "أول تشغيل: أنشئ حساب السوبر أدمن (أنت)."
  read -p "اسم المستخدم بالإنجليزي: " U
  while true; do read -s -p "كلمة المرور (10 أحرف على الأقل): " P; echo; [ ${#P} -ge 10 ] && break; echo "قصيرة، جرّب من جديد."; done
  sed -i '' "s|^ADMIN_USERNAME=.*|ADMIN_USERNAME=$U|" .env
  printf '%s\n' "ADMIN_PASSWORD=$P" > .pw && grep -v '^ADMIN_PASSWORD=' .env > .env.t && cat .env.t .pw > .env && rm .env.t .pw
fi
( sleep 2; open "http://localhost:8787/"; open "http://localhost:8787/dashboard/" ) &
npm start

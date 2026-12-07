# بطاقات المحفظة الرقمية للطابور (Google Wallet + Apple Wallet) — المرحلة 1

تتيح هذه الميزة الإضافية المدفوعة للعميل إضافة تذكرة الطابور إلى **Google Wallet** أو **Apple Wallet** مباشرة من صفحة التذكرة (`/queue` / `queue.html`)، مع تحديث تلقائي لحالة التذكرة والترتيب عند النداء أو التحويل أو بدء الخدمة أو الإغلاق اليومي.

## البوابات الأمنية والصلاحيات (Feature Flag + Paid Add-on)
- **المفتاح العام (`WALLET_PASSES_ENABLED`)**: الافتراضي `false`. عند أي قيمة غير `'true'`، ترجع جميع مسارات `/api/v1/wallet/...` حالة `404` ولا تظهر أي أزرار في الواجهة.
- **الاشتراك المدفوع للمنشأة (`wallet_passes_addon_enabled`)**: يتحقق الخادم أيضاً من تفعيل الإضافة للمنشأة في `tenant_entitlements` (أو عبر إجراء الإدارة `enable-wallet-passes-addon`). بدون التفعيل ترجع مسارات إصدار البطاقة `403 ADDON_REQUIRED` ولا تظهر الأزرار في الواجهة.
- **حماية الخصوصية (PDPL / Zero-PII)**: لا تحتوي البطاقات على اسم العميل أو رقم جواله — تقتصر على رقم التذكرة، اسم المسار/الطابور، الترتيب، الانتظار التقريبي، والحالة.
- **حذف تلقائي بعد 7 أيام**: تُحذف تسجيلات الأجهزة في `wallet_registrations` وبيانات البطاقة المغلقة بعد انتهاء/إغلاق التذكرة بـ 7 أيام عبر `purge_expired_wallet_registrations(7)` و`cron-queue-pdpl`.

## متغيرات البيئة المطلوبة (Server-only)
أضف المتغيرات التالية في Vercel → Project → Settings → Environment Variables ثم أعد النشر (Redeploy):

| المتغير | الوصف |
|---|---|
| `WALLET_PASSES_ENABLED` | `'true'` لتفعيل الميزة على مستوى المنصة (الافتراضي `'false'`) |
| `WALLET_AUTH_SECRET` | سر عشوائي قوي (32+ بايت) لاشتقاق `authenticationToken` لبطاقات Apple Wallet عبر HMAC-SHA256 |
| `WALLET_BASE_URL` | الرابط العام الأساسي للمنصة بصيغة `https://...` (مثال: `https://mken.live`) لبناء `webServiceURL` |
| `GOOGLE_WALLET_ISSUER_ID` | معرّف مُصدر Google Wallet من Google Pay & Wallet Console |
| `GOOGLE_WALLET_SA_EMAIL` | بريد حساب الخدمة (Service Account Email) المصرح له في Google Wallet API |
| `GOOGLE_WALLET_SA_PRIVATE_KEY` | المفتاح الخاص PEM لحساب خدمة Google (مع دعم `\n` في متغير سطر واحد) |
| `APPLE_PASS_TYPE_ID` | معرّف Pass Type ID من Apple Developer (مثل `pass.live.mken.queue`) |
| `APPLE_TEAM_ID` | معرّف الفريق في Apple Developer (10 أحرف/أرقام) |
| `APPLE_PASS_CERT_PEM_B64` | شهادة Pass Type ID بصيغة PEM مرمّزة Base64 |
| `APPLE_PASS_KEY_PEM_B64` | المفتاح الخاص لشهادة Pass Type ID بصيغة PEM مرمّزة Base64 |
| `APPLE_PASS_KEY_PASSPHRASE` | كلمة مرور المفتاح الخاص للشهادة (اختياري إذا كان المفتاح غير مشفّر) |
| `APPLE_WWDR_PEM_B64` | شهادة Apple Worldwide Developer Relations (WWDR G4) بصيغة PEM مرمّزة Base64 |

## المسارات (API Endpoints)
جميعها تحت الدالة الموحّدة `mkn-theme/src/app/api/v1/wallet/[[...extra]]/route.ts`:

- `GET /api/v1/wallet/google/save?ticket_id=&session_token=` — يتحقق من `session_token` ومعدل الطلبات، وينشئ/يحدّث الكائن ثم يعيد `{ ok: true, saveUrl }`.
- `GET /api/v1/wallet/apple/pass?ticket_id=&session_token=` — يتحقق من `session_token` ومعدل الطلبات، ثم يعيد ملف `.pkpass` (`application/vnd.apple.pkpass`).
- بروتوكول تحديث بطاقات Apple Wallet:
  - `POST /api/v1/wallet/apple/v1/devices/{deviceLibraryIdentifier}/registrations/{passTypeIdentifier}/{serialNumber}`
  - `DELETE /api/v1/wallet/apple/v1/devices/{deviceLibraryIdentifier}/registrations/{passTypeIdentifier}/{serialNumber}`
  - `GET /api/v1/wallet/apple/v1/devices/{deviceLibraryIdentifier}/registrations/{passTypeIdentifier}?passesUpdatedSince=`
  - `GET /api/v1/wallet/apple/v1/passes/{passTypeIdentifier}/{serialNumber}`
  - `POST /api/v1/wallet/apple/v1/log`

## قاعدة البيانات (Migration)
راجع الملف `db/migrations/2026-11-28-wallet-passes.sql` قبل تشغيله يدوياً في Supabase SQL Editor. يضيف:
- جدول `wallet_passes` و`wallet_registrations` مع تفعيل `RLS` وحجب `anon` و`authenticated`.
- أعمدة صلاحية الباقة المدفوعة في `tenant_entitlements`.
- دالة `purge_expired_wallet_registrations(7)` لحذف تسجيلات الأجهزة بعد 7 أيام من انتهاء التذكرة.

## خطوات الاختبار اليدوي على جوال حقيقي
1. شغّل الـ migration `db/migrations/2026-11-28-wallet-passes.sql` في Supabase.
2. أنشئ حساب **Google Pay & Wallet Issuer** واربط بريد الـ Service Account في Google Wallet Console.
3. فعّل **Apple Developer Pass Type ID** وأصدر شهادة التوقيع + شهادة **WWDR G4** بصيغة PEM Base64.
4. اضبط متغيرات البيئة الـ 12 في Vercel ثم نفّذ Redeploy.
5. فعّل إضافة المحفظة للمنشأة التجريبية من لوحة الإدارة (أو `action=enable-wallet-passes-addon`).
6. افتح صفحة الطابور من النطاق الفرعي للمنشأة على جوال **Android** و**iPhone**، احجز تذكرة، وأضف البطاقة للمحفظة.
7. استدعِ التذكرة (`call-next`) من شاشة الكاونتر وتأكّد من وصول التحديث اللحظي للبطاقة على الجوال.
8. أغلق اليوم (`queue-rollover`) وتأكّد من تحول حالة البطاقة إلى **منتهية**.

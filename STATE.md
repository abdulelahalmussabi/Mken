# STATE.md — الحالة الحية

- **آخر تحديث:** 2026-12-05
- **الفرع النشط:** `fix/launch-security-blockers` (أُعيد تأسيسه على أحدث `origin/master`، دون دمج)
- **الحالة:** جاهز لمراجعة PR. لا تُشغَّل الهجرات ولا يُغيَّر شيء في Vercel/Supabase من هذا الفرع.

## ما أُنجز أمنياً
- عزل الطابور من المضيف أو الجلسة فقط؛ لا يوجد fallback إلى `querySlug` / `?tenant=`.
- مصادقة إلزامية على `/api/v1/erp-reports` و`/api/v1/procurement` و`/api/v1/governance` و`/api/v1/pos/get-ticket-details` (جلسة `resolveTenantScope` أو `TENANT_API_KEYS`). بلا مصادقة = 401، وكل استعلام مقيّد بـ `tenant_id` المستدعى.
- كل مسارات الكرون تُرجع 500 إذا غاب `CRON_SECRET`، ولا تتخطى التحقق (بما فيها `x-vercel-cron`).
- إزالة الأسرار الثابتة وfallback مفاتيح HMAC/التشفير/التراخيص. غياب المتغير المطلوب يرمي خطأ واضحاً.
- `db/queue-pos-link-schema.sql`: `order_id TEXT` ليطابق `mken_orders.id` في `scripts/setup-db.sql` (تعديل الملف فقط، دون تشغيل).
- فحص `scripts/check-no-hardcoded-secrets.cjs` داخل `npm run test:secrets` و`smoke-test.yml`، ويتخطى `node_modules` و`.next`.

## مطلوب يدوياً قبل الإطلاق
1. ضبط المتغيرات في Vercel (الأسماء فقط): `ADMIN_SESSION_SECRET`، `QUEUE_STAFF_SECRET`، `CRON_SECRET`، `TOKEN_ENCRYPTION_KEY`، `NATIONAL_ID_HMAC_SECRET`، `DISPATCH_SIGNING_SECRET`، `CAPABILITY_TOKEN_SECRET`، `LICENSE_PRIVATE_KEY`، `LICENSE_PUBLIC_KEY`، `LICENSE_HMAC_SECRET`، و`TENANT_API_KEYS` عند استخدام مفتاح API. كلمات زرع الحسابات عند تشغيل السكربتات: `MKEN_ADMIN_PASSWORD`، `MAHROUSA_ADMIN_PASSWORD`، `ALMASABI_ADMIN_PASSWORD`، `DEMO_ADMIN_PASSWORD`، `REWAQ_ADMIN_PASSWORD`، `REWAQ_STAFF_PIN` أو `ADMIN_PIN`. اختبار e2e: `E2E_DEMO_PASSWORD` أو `DEMO_ADMIN_PASSWORD`.
2. تدوير المفتاح الخاص للتراخيص لأن القيمة السابقة ظهرت في سجل Git، وتغيير كلمات الحسابات المزروعة: `admin`، `almahrusa`، `almahrosa`، `almasabi`، `rewa`، `rewaq`، `demo`.
3. مراجعة ثم تشغيل الهجرات المعلقة يدوياً، ومنها `db/migrations/2026-12-01-security-hardening-invoker-and-grants.sql`، وتطبيق `order_id TEXT` في `db/queue-pos-link-schema.sql` إذا كان العمود ما زال بغير نوع النص على القاعدة الحية.

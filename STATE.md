# STATE.md — الحالة الحية

- **آخر تحديث:** 2026-12-02
- **الفرع النشط:** `fix/launch-security-blockers` (متفرع من `master` دون دمجه أو تعديله)
- **الحالة:** جاهز لمراجعة PR وتنفيذ التدوير اليدوي للأسرار والهجرات المعلقة

## ما أُنجز أمنياً
- حذف كلمة المرور المسرّبة، `ADMIN_PIN` الافتراضي، وكل القيم الاحتياطية في الكود والسكربتات والاختبارات و`docker-compose` (قراءة إلزامية من env).
- حذف المفتاح الخاص الثابت للتراخيص وتوحيد `LICENSE_PRIVATE_KEY` / `LICENSE_PUBLIC_KEY` دون fallback، وإزالة fallback توقيع الموظفين (`QUEUE_STAFF_SECRET`) والتشفير وOAuth.
- إضافة فحص CI للأسرار الثابتة: `scripts/check-no-hardcoded-secrets.cjs` (`npm run test:secrets` وفي `smoke-test.yml`).
- مراجعة وإصلاح `db/queue-pos-link-schema.sql` (`order_id TEXT` و`pg_advisory_xact_lock` و`FORCE RLS`) واقتراح `db/migrations/2026-12-01-security-hardening-invoker-and-grants.sql` (دون تشغيل).

## مطلوب يدوياً قبل الإطلاق
1. إضافة/تحديث في Vercel: `ADMIN_SESSION_SECRET`، `QUEUE_STAFF_SECRET`، وتوليد زوج `LICENSE_PRIVATE_KEY` / `LICENSE_PUBLIC_KEY` جديد (المفتاح السابق مكشوف في سجل Git)، ومتغيرات `*_ADMIN_PASSWORD` عند استخدام سكربتات الزرع.
2. تغيير كلمات مرور الحسابات المزروعة: `admin`، `almahrusa`، `almahrosa`، `almasabi`، `rewa`، `rewaq`، `demo` (ورمز PIN `almahrusa` و`rewaq`).
3. مراجعة وتشغيل الهجرات المعلقة ثم `2026-12-01-security-hardening-invoker-and-grants.sql`.

## آخر تحقق (2026-12-02)
- `check-no-hardcoded-secrets.cjs` / `tsc --noEmit` / `next build --webpack` / `verify-api-routes.cjs` / `test-license-sign.cjs` / `queue-enterprise-licensing` / `queue-mkn-e2e.cjs (start)`: نجحت.
- `test:queue`: نجح 11 اختباراً، تخطي 2 لغياب `pg` محلياً، وفشل `queue-tenant-isolation:94` بسبب تعديل مسبق غير مُثبت (`querySlug` في `queue-guard.js`).

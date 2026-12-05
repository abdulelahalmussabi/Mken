# STATE.md — الحالة الحية

- **آخر تحديث:** 2026-12-05
- **الفرع النشط:** `fix/db-hardening-v2` (من `master`، دون دمج)
- **الحالة:** جاهز لمراجعة PR. لا تُشغَّل الهجرات ولا يُغيَّر شيء في Vercel/Supabase من هذا الفرع.

## ما تغيّر في هذا الفرع
- بوابة الموظفين (`public/js/staff.js` و`/api/staff/login` و`/api/staff/me/appointments`) لم تعد تستدعي `verify_staff_pin` / `get_staff_appointments` / `update_staff_appointment_status` من المتصفح. التحقق عبر service role، ثم كوكي `mkn_staff_session` موقّع و`httpOnly`. تحديث الحالة يشترط الجلسة ويُقيَّد بموظف المنشأة.
- قفل PIN: 5 إخفاقات ثم 429 لمدة 15 دقيقة (ذاكرة العملية). الاختبار: `tests/staff-portal-auth.test.cjs`.
- `get_zone_fleet_deficit` و`get_merchant_ai_insights` غير موجودتين حياً. الواجهتان في `public/js` توقفتا عن `.rpc` بمفتاح anon وبقي فيهما TODO لمسار خادم لاحقاً، دون كسر البناء.
- الهجرة المعتمدة للمراجعة اليدوية: `db/migrations/2026-12-05-security-hardening-v2.sql`.
- `db/migrations/2026-12-01-security-hardening-invoker-and-grants.sql` معلّمة SUPERSEDED ولا تُحذف ولا تُشغَّل.

## ترتيب التشغيل
1. ادمج وانشر الكود أولاً.
2. ثم شغّل يدوياً `db/migrations/2026-12-05-security-hardening-v2.sql` فقط.
3. تشغيل SQL قبل النشر يقطع `staff.html` القديمة التي ما زالت على مفتاح anon.

## دوال RLS (لا تُسحب من authenticated)
- `current_tenant_slug` و`is_super_admin` مستدعيتان من سياسات بلا `TO` في `db/tenant-isolation-rls.sql` و`db/guest-adaptive-iam-schema.sql`، ومنها حجز anon عندما تكون `current_tenant_slug()` فارغة. لم يُسحب EXECUTE عنهما من anon ولا من authenticated.
- `queue_is_tenant_staff` مستدعاة فقط من سياسات `TO authenticated` في هجرات الطابور. الهجرة تسحبها من anon وPUBLIC وتبقيها لـ authenticated وservice_role.

## مطلوب يدوياً قبل الإطلاق
1. لا متغيرات جديدة. المطلوب أصلاً على الخادم: `ADMIN_SESSION_SECRET` (توقيع جلسة الموظف) و`SUPABASE_SERVICE_ROLE_KEY` (التحقق ومواعيد الموظف). بقية أسماء الإطلاق السابق ما زالت قائمة إن لم تُضبط: `QUEUE_STAFF_SECRET`، `CRON_SECRET`، `TOKEN_ENCRYPTION_KEY`، `NATIONAL_ID_HMAC_SECRET`، `DISPATCH_SIGNING_SECRET`، `CAPABILITY_TOKEN_SECRET`، `LICENSE_PRIVATE_KEY`، `LICENSE_PUBLIC_KEY`، `LICENSE_HMAC_SECRET`، و`TENANT_API_KEYS` عند استخدام مفتاح API.
2. تدوير المفتاح الخاص للتراخيص لأن القيمة السابقة ظهرت في سجل Git، وتغيير كلمات الحسابات المزروعة.
3. لا تُشغَّل هجرة 2026-12-01. بعد النشر شغّل v2 فقط، وطبّق `order_id TEXT` في `db/queue-pos-link-schema.sql` إذا كان العمود ما زال بغير نوع النص.

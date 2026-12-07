# STATE.md — الحالة الحية (أقل من 40 سطراً)
تاريخ التحديث: 2026-11-29
الفرع / مجلد العمل: `feat/wallet-passes-phase1` (`m:\de7me\mken-wallet-passes`) — `master` غير ممسوس.

## ما تم إنجازه (المرحلة 1 — Queue Wallet Passes كخدمة إضافية مدفوعة)
- **وحدة المحفظة (`mkn-theme/src/server/platform/wallet/`)**: `store.js`, `google.js`, `apple.js`, `apple-web-service.js`, `notify.js`, `handler.js`, `index.js` + موجه موحّد `mkn-theme/src/app/api/v1/wallet/[[...extra]]/route.ts` و`invoke.cjs`.
- **تفعيل الإضافة والتكامل**: بوابة `WALLET_PASSES_ENABLED` + صلاحية المنشأة `wallet_passes_addon_enabled` وإجراء `enable-wallet-passes-addon` وبطاقة التفعيل في `admin-queue.js`، وأزرار المحفظة في `queue.html` / `queue-store.js` / `queue-client.js`.
- **التحديث الآلي وPDPL**: ربط `queue.js`, `queue-day.js`, `/api/cron/queue-rollover/route.ts`, و`cron-queue-pdpl.js` (حذف تسجيلات الأجهزة بعد 7 أيام).
- **القاعدة والوثائق والاختبارات**: `db/migrations/2026-11-28-wallet-passes.sql` (مع RLS كامل)، `docs/wallet-passes.md`، `.env.example`، `tests/queue-wallet-passes.test.cjs`.

## بانتظار موافقة وإجراء المستخدم
- مراجعة وتنفيذ `db/migrations/2026-11-28-wallet-passes.sql` على Supabase يدوياً.
- إعداد حساب Google Wallet Issuer ومفاتيح Service Account (تجنب تفعيل الإنتاج قبل اعتماد الشهادات).
- توفير عضوية Apple Developer وشهادة Pass Type ID وWWDR Base64.
- ضبط متغيرات البيئة الـ 12 في Vercel (بدءاً من Preview ثم Production بعد الاختبار على جهاز حقيقي) ثم إعادة النشر.

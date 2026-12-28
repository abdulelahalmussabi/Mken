import { FREELANCE_DOCUMENT_NUMBER } from "@/lib/mken/platform-identity";
import { SAVER_PRICE_DISPLAY_AR, SAVER_PRICE_DISPLAY_EN } from "@/lib/mken/plans";

export const privacyHtml = `
<article id="ar" lang="ar" dir="rtl">
  <p class="lp-legal__kicker">سياسة الخصوصية · آخر تحديث: 27 ديسمبر 2026</p>
  <h1>سياسة الخصوصية لمنصة مكّن</h1>
  <p>تحترم منصة <strong>مكّن</strong> (الموقع: <a href="https://mken.live">https://mken.live</a> والنطاقات الفرعية مثل <span dir="ltr">*.mken.live</span>) خصوصيتك. توضّح هذه الصفحة البيانات التي نجمعها — بما في ذلك بيانات Google عند تسجيل الدخول أو ربط الخدمات — وكيف نستخدمها، ونحفظها، ونحذفها. نلتزم بنظام حماية البيانات الشخصية السعودي (PDPL) الصادر عن سدايا، وبسياسة بيانات مستخدمي خدمات Google APIs بما في ذلك متطلبات الاستخدام المحدود (Limited Use).</p>
  <h2>1. من نحن</h2>
  <p>مكّن منصة سعودية متعددة المستأجرين تقدّم مواقع للأعمال، فوترة، واتساب CRM، وتحسين الظهور على خرائط Google. المسؤول عن معالجة البيانات هو مشغّل المنصة على النطاق mken.live (وثيقة عمل حر رقم: <span dir="ltr">${FREELANCE_DOCUMENT_NUMBER}</span>). للتواصل: <a href="mailto:info@mken.live">info@mken.live</a> أو واتساب <a href="https://wa.me/966543530333" dir="ltr">+966 54 353 0333</a>.</p>
  <h2>2. بيانات Google التي نصل إليها</h2>
  <p>عند استخدام حساب Google معنا، نطلب فقط الصلاحيات اللازمة للخدمة التي اخترتها:</p>
  <h3>أ) تسجيل الدخول بحساب Google (المصادقة)</h3>
  <p>إذا سجّلت الدخول عبر Google، نحصل على بيانات الملف الأساسية اللازمة لإنشاء الحساب أو ربطه:</p>
  <ul>
    <li>الاسم المعروض في حساب Google</li>
    <li>عنوان البريد الإلكتروني</li>
    <li>معرّف الحساب (معرّف المستخدم لدى Google)</li>
    <li>صورة الملف الشخصي إن وُجدت</li>
  </ul>
  <p><strong>الغرض الوحيد:</strong> المصادقة وإنشاء الحساب وإظهار اسمك داخل المنصة. لا نستخدم بيانات تسجيل الدخول عبر Google للإعلان عنك، ولا نبيعها، ولا نشاركها مع أطراف ثالثة لأغراض تسويقية.</p>
  <h3>ب) ربط الملف التجاري على Google (Google Business Profile)</h3>
  <p>إذا وافقت على ربط نشاطك التجاري، نطلب صلاحية <span dir="ltr">business.manage</span> لإدارة ملفك نيابةً عنك. قد تشمل البيانات:</p>
  <ul>
    <li>رموز الوصول والتحديث (OAuth access/refresh tokens) لتشغيل الربط، وتُحفظ مشفرة بالكامل بمعيار <span dir="ltr">AES-256-GCM</span> لحمايتها وفق متطلبات الهيئة الوطنية للأمن السيبراني (NCA).</li>
    <li>بيانات المواقع: الاسم، العنوان، الهاتف، الموقع الإلكتروني، ساعات العمل، والتصنيف الجغرافي.</li>
    <li>التقييمات والردود والمنشورات والصور المرتبطة بالملف.</li>
  </ul>
  <p>نستخدم هذه البيانات فقط لعرض حالة الربط، ومزامنة بيانات النشاط (NAP)، ونشر المحتوى الذي تعتمده يدوياً، والرد على التقييمات وفق إعداداتك. لا نقوم بالنشر التلقائي نيابةً عنك دون موافقة مسبقة وصريحة. يمكنك إلغاء الربط في أي وقت من لوحة الإدارة (حيث يتم إتلاف الرموز المشفرة فوراً) أو من <a href="https://myaccount.google.com/permissions" rel="noopener" target="_blank">صلاحيات حساب Google</a>.</p>
  <h3>ج) إعلانات Google (إن فعّلتها)</h3>
  <p>عند ربط حساب إعلانات Google بموافقتك، نصل إلى بيانات الحملات والحساب اللازمة لإدارة الإعلانات وعرض التقارير داخل لوحة مكّن فقط. لا نستخدم بيانات إعلاناتك لبناء ملفات إعلانية لطرف ثالث.</p>
  <h2>3. بيانات أخرى نجمعها</h2>
  <ul>
    <li><strong>حسابات المنصة:</strong> الاسم، البريد، رقم الجوال، بيانات النشاط التجاري التي تدخلها (مثل السجل التجاري والرقم الضريبي عند طلب الفوترة).</li>
    <li><strong>معاينة الموقع:</strong> رابط خرائط Google ورقم الجوال وموافقة صريحة عند إنشاء معاينة.</li>
    <li><strong>الرسائل والمدفوعات:</strong> محتوى محادثات واتساب اللازمة للخدمة، وبيانات الدفع عبر مزوّد الدفع (مثل Moyasar) دون تخزين رقم البطاقة الكامل لدينا.</li>
    <li><strong>التشغيل:</strong> سجلات تقنية محدودة (عنوان IP تقريبي، نوع المتصفح، أخطاء الخادم) لحماية الخدمة ومنع الإساءة.</li>
  </ul>
  <h2>4. كيف نستخدم البيانات</h2>
  <ul>
    <li>إنشاء الحساب وتسجيل الدخول وإدارة الجلسة</li>
    <li>تقديم خدمات الموقع، الحجز، الفوترة، واتساب، وخرائط Google</li>
    <li>التواصل حول الحساب والدعم والتنبيهات التشغيلية</li>
    <li>الامتثال النظامي (مثل متطلبات الفوترة الإلكترونية عند تفعيلها)</li>
    <li>أمن المنصة ومنع الاحتيال</li>
  </ul>
  <p>لا نبيع البيانات الشخصية. لا نستخدم بيانات مستخدمي Google لتطوير نماذج ذكاء اصطناعي عامة، ولا نشاركها مع تطبيقات أخرى إلا كمعالجين تقنيين ضروريين لتشغيل الخدمة.</p>
  <h2>5. سياسة الاستخدام المحدود لبيانات Google</h2>
  <p>استخدام مكّن ونقلها لأي تطبيق آخر للمعلومات المستلمة من واجهات Google البرمجية يلتزم بـ <a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noopener" target="_blank">Google API Services User Data Policy</a> بما في ذلك متطلبات الاستخدام المحدود (Limited Use). تحديداً:</p>
  <ul>
    <li>نستخدم بيانات Google فقط لتوفير وتحسين الميزات الظاهرة للمستخدم التي طلبها</li>
    <li>لا ننقل بيانات Google إلى أطراف ثالثة إلا إذا كان ذلك ضرورياً لتقديم الخدمة، أو للأمن، أو للامتثال القانوني، أو بموافقة المستخدم</li>
    <li>لا نستخدم بيانات Google للإعلان، بما في ذلك الإعلان المخصص أو إعادة الاستهداف أو الإعلانات المعتمدة على الاهتمامات</li>
    <li>لا يسمح للبشر بقراءة بيانات Google إلا بموافقة المستخدم للدعم، أو لأغراض أمنية/قانونية، أو عندما تكون البيانات مجمّعة ومجهولة الهوية</li>
  </ul>
  <h2>6. أين تُحفظ البيانات ولمن تُشارك والتعمية التشفيرية</h2>
  <p>تُستضاف المنصة لدى مزوّدين تقنيين يعملون كمعالجين وفق تعليماتنا، أبرزهم Vercel (الاستضافة) وSupabase (قاعدة البيانات والمصادقة). تُحفظ رموز Google OAuth على الخادم بعد تشفيرها ببروتوكول <span dir="ltr">AES-256-GCM</span> ولا تُعرض في المتصفح ولا تُخزن كنص صريح، مع تطبيق سجلات تدقيق أمنية رقمية محصنة (Audit Logs) لجميع عمليات الربط والمزامنة.</p>
  <p><strong>نقل البيانات عبر الحدود:</strong> يشمل مزوّدو البنية التحتية المعالجون للبيانات كلاً من <strong>Supabase</strong> (مستضافة في مومباي، الهند) و<strong>Vercel</strong> (مستضافة في الولايات المتحدة الأمريكية)، وعليه قد تُخزَّن بعض البيانات الشخصية أو تُعالَج خارج المملكة العربية السعودية. يتم هذا النقل وفق ضمانات تعاقدية وتقنية مناسبة وبما يتوافق مع نظام حماية البيانات الشخصية السعودي (PDPL) ولائحة نقل البيانات الشخصية إلى خارج المملكة الصادرة عن الهيئة السعودية للبيانات والذكاء الاصطناعي (سدايا - SDAIA).</p>
  <p>قد نشارك حداً أدنى من البيانات مع:</p>
  <ul>
    <li>مزوّد الدفع لإتمام الفاتورة</li>
    <li>WhatsApp Cloud API لإرسال الرسائل التي تطلبها</li>
    <li>الجهات المختصة إذا ألزمنا النظام بذلك وفق الأنظمة السارية في المملكة العربية السعودية</li>
  </ul>
  <h2>7. مدة الاحتفاظ والإتلاف التلقائي</h2>
  <p>نحتفظ ببيانات الحساب طوال فترة الاشتراك وما يلزم للالتزامات النظامية (مثل الفواتير). رموز Google تُحفظ مشفرة بينما الربط فعّال، ويتم إتلافها فورياً ونهائياً من قواعد البيانات بمجرد طلب إلغاء الربط (Disconnect) أو حذف الحساب دون أي نسخ استرجاعية معلقة. سجلات الأمان تُحفظ مدة محدودة ثم تُحذف أو تُجهَّل.</p>
  <h2>8. حقك في الوصول والحذف</h2>
  <p>يمكنك طلب الاطلاع على بياناتك أو تصحيحها أو حذفها أو سحب الموافقة. لطلب حذف بيانات Google أو حساب مكّن:</p>
  <ol>
    <li>ألغِ ربط Google من إعدادات لوحة الإدارة إن وُجد، و/أو أزل صلاحية «مكّن» من <a href="https://myaccount.google.com/permissions" rel="noopener" target="_blank">myaccount.google.com/permissions</a>.</li>
    <li>راسلنا على <a href="mailto:info@mken.live">info@mken.live</a> بعنوان «طلب حذف بيانات» واذكر البريد المستخدم في الحساب.</li>
    <li>أو راسل واتساب <a href="https://wa.me/966543530333" dir="ltr">+966 54 353 0333</a>.</li>
  </ol>
  <p>نعالج طلب الحذف خلال 30 يوماً ما لم يُلزمنا النظام بالاحتفاظ بسجل معيّن (مثل الفواتير). حذف الحساب يزيل بيانات الملف الشخصي وبيانات Google المرتبطة به من أنظمتنا التشغيلية.</p>
  <h2>9. ملفات الارتباط والتقنية المشابهة</h2>
  <p>نستخدم ملفات ضرورية للجلسة وتسجيل الدخول وأمن النماذج. لا نضع ملفات إعلان من أطراف ثالثة على صفحة سياسة الخصوصية هذه.</p>
  <h2>10. الأطفال</h2>
  <p>خدمات مكّن موجّهة لأصحاب الأعمال وليس لمن هم دون 18 عاماً. لا نجمع عن علم بيانات أطفال.</p>
  <h2>11. التعديلات</h2>
  <p>قد نحدّث هذه السياسة عند تغيّر الخدمة أو النظام. تاريخ «آخر تحديث» أعلى الصفحة هو المرجع. الاستمرار في استخدام المنصة بعد التحديث يعني الاطلاع على النسخة الجديدة.</p>
  <h2>12. التواصل</h2>
  <p>مسؤول الخصوصية / الدعم: <a href="mailto:info@mken.live">info@mken.live</a> · واتساب <a href="https://wa.me/966543530333" dir="ltr">+966 54 353 0333</a> · المملكة العربية السعودية.</p>
  <p>انظر أيضاً: <a href="/terms">شروط الخدمة</a> · <a href="/refund">سياسة الاسترجاع</a>.</p>
</article>
<hr>
<article id="en" lang="en" dir="ltr">
  <p class="lp-legal__kicker">Privacy Policy · Last updated: 27 December 2026</p>
  <h1>Mken Privacy Policy</h1>
  <p><strong>Mken</strong> (website: <a href="https://mken.live">https://mken.live</a> and subdomains such as *.mken.live) explains here what data we collect — including Google user data when you sign in or connect Google services — how we use it, how we store it, and how you can request deletion. We comply with the Saudi Personal Data Protection Law (PDPL / SDAIA) and the Google API Services User Data Policy, including the Limited Use requirements.</p>
  <h2>1. Who we are</h2>
  <p>Mken is a Saudi multi-tenant platform for business websites, invoicing, WhatsApp CRM, and Google Maps / Business Profile tools. The data controller is the operator of mken.live (Freelance Work Document No. <span dir="ltr">${FREELANCE_DOCUMENT_NUMBER}</span>). Contact: <a href="mailto:info@mken.live">info@mken.live</a> or WhatsApp <a href="https://wa.me/966543530333">+966 54 353 0333</a>.</p>
  <h2>2. Google user data we access</h2>
  <p>We request only the Google scopes needed for the feature you choose:</p>
  <h3>A) Google Sign-In (authentication)</h3>
  <p>If you sign in with Google, we receive basic profile data required to create or link your account:</p>
  <ul>
    <li>Name associated with your Google account</li>
    <li>Email address</li>
    <li>Google account identifier (user ID / sub)</li>
    <li>Profile photo, if your Google account provides one</li>
  </ul>
  <p><strong>Sole purpose:</strong> authentication, account creation, and displaying your name inside the product. We do not use Google Sign-In data to advertise to you, sell it, or share it with third parties for marketing.</p>
  <h3>B) Google Business Profile connection</h3>
  <p>If you authorize connecting your business listing, we request the <code>business.manage</code> scope to manage the listing on your behalf. Data may include:</p>
  <ul>
    <li>OAuth access and refresh tokens needed to maintain the connection, stored fully encrypted at rest using <code>AES-256-GCM</code> in compliance with Saudi National Cybersecurity Authority (NCA) controls.</li>
    <li>Location data: name, address, phone, website, hours, and business category.</li>
    <li>Reviews, review replies, posts, and photos on the listing.</li>
  </ul>
  <p>We use this data only to show connection status, sync business NAP data, publish content you explicitly review and approve, and reply to reviews according to your settings. We do not automatically publish posts without prior explicit authorization. You may disconnect at any time in the admin panel (which immediately and permanently purges stored tokens) or via <a href="https://myaccount.google.com/permissions" rel="noopener" target="_blank">Google Account permissions</a>.</p>
  <h3>C) Google Ads (if you enable it)</h3>
  <p>If you connect Google Ads, we access campaign and account data needed to manage ads and show reports inside Mken only. We do not use your ads data to build advertising profiles for third parties.</p>
  <h2>3. Other data we collect</h2>
  <ul>
    <li><strong>Platform accounts:</strong> name, email, mobile number, and business details you enter (for example commercial registration or tax numbers when invoicing is enabled).</li>
    <li><strong>Site preview:</strong> a Google Maps URL, mobile number, and explicit consent when you create a preview.</li>
    <li><strong>Messaging and payments:</strong> WhatsApp conversation content needed to provide the service, and payment metadata via our payment processor (for example Moyasar). We do not store full card numbers.</li>
    <li><strong>Operations:</strong> limited technical logs (approximate IP, browser type, server errors) for security and abuse prevention.</li>
  </ul>
  <h2>4. How we use data</h2>
  <ul>
    <li>Create accounts, sign you in, and manage sessions</li>
    <li>Provide website, booking, invoicing, WhatsApp, and Google Maps features</li>
    <li>Send account, support, and operational messages</li>
    <li>Meet legal obligations (for example e-invoicing when enabled)</li>
    <li>Secure the platform and prevent fraud</li>
  </ul>
  <p>We do not sell personal data. We do not use Google user data to train general-purpose AI models, and we do not transfer Google user data to other apps except to subprocessors required to run the service.</p>
  <h2>5. Google Limited Use</h2>
  <p>Mken's use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noopener" target="_blank">Google API Services User Data Policy</a>, including the Limited Use requirements. In particular:</p>
  <ul>
    <li>We use Google user data only to provide or improve user-facing features that are prominent in the requesting app</li>
    <li>We do not transfer Google user data to third parties except as necessary to provide the service, for security, to comply with law, or with user consent</li>
    <li>We do not use Google user data for serving advertisements, including personalized, retargeting, or interest-based ads</li>
    <li>Humans do not read Google user data unless we have the user’s affirmative agreement for support, it is necessary for security / legal compliance, or the data is aggregated and anonymized</li>
  </ul>
  <h2>6. Storage, security controls, and encryption</h2>
  <p>The platform is hosted with technical processors acting on our instructions, primarily Vercel (hosting) and Supabase (database and authentication). Google OAuth tokens are stored on the server encrypted at rest using <code>AES-256-GCM</code>, are never stored in plaintext, and are never exposed in the client browser. Digital audit logs track all synchronization and management events.</p>
  <p><strong>Cross-border data transfer:</strong> Our infrastructure subprocessors include <strong>Supabase</strong> (hosted in Mumbai, India) and <strong>Vercel</strong> (hosted in the United States), so some personal data may be stored or processed outside the Kingdom of Saudi Arabia. Any such cross-border transfer is carried out with appropriate contractual and technical safeguards in accordance with the Saudi Personal Data Protection Law (PDPL) and the Saudi Data and Artificial Intelligence Authority (SDAIA) regulations on transferring personal data outside the Kingdom.</p>
  <p>We may share the minimum necessary data with:</p>
  <ul>
    <li>Our payment processor to complete a charge</li>
    <li>WhatsApp Cloud API to send messages you request</li>
    <li>Competent Saudi authorities when statutory laws require it</li>
  </ul>
  <h2>7. Retention and immediate destruction</h2>
  <p>We keep account data for the life of the subscription and as required for legal records (for example invoices). Google tokens are encrypted while the connection is active and are permanently destroyed immediately upon disconnection or account deletion. Security logs are kept for a limited period and then purged or anonymized.</p>
  <h2>8. Access and deletion</h2>
  <p>You may request access, correction, deletion, or withdrawal of consent. To delete Google data or your Mken account:</p>
  <ol>
    <li>Disconnect Google from admin settings if available, and/or remove Mken under <a href="https://myaccount.google.com/permissions" rel="noopener" target="_blank">myaccount.google.com/permissions</a>.</li>
    <li>Email <a href="mailto:info@mken.live">info@mken.live</a> with the subject “Data deletion request” and the email on the account.</li>
    <li>Or message WhatsApp <a href="https://wa.me/966543530333">+966 54 353 0333</a>.</li>
  </ol>
  <p>We process deletion requests within 30 days unless a legal retention duty applies (for example invoices). Account deletion removes profile data and associated Google data from our operational systems.</p>
  <h2>9. Cookies</h2>
  <p>We use cookies that are necessary for sessions, sign-in, and form security. This privacy page does not set third-party advertising cookies.</p>
  <h2>10. Children</h2>
  <p>Mken is intended for business operators, not for anyone under 18. We do not knowingly collect children’s data.</p>
  <h2>11. Changes</h2>
  <p>We may update this policy when the product or the law changes. The “Last updated” date at the top is the source of truth. Continued use after an update constitutes notice of the new version.</p>
  <h2>12. Contact</h2>
  <p>Privacy / support: <a href="mailto:info@mken.live">info@mken.live</a> · WhatsApp <a href="https://wa.me/966543530333">+966 54 353 0333</a> · Kingdom of Saudi Arabia.</p>
  <p>See also: <a href="/terms">Terms of Service</a> · <a href="/refund">Refund Policy</a>.</p>
</article>
`;

export const termsHtml = `
<article id="ar" lang="ar" dir="rtl">
  <p class="lp-legal__kicker">شروط الخدمة · آخر تحديث: 27 ديسمبر 2026</p>
  <h1>شروط خدمة منصة مكّن</h1>
  <p>باستخدامك موقع <a href="https://mken.live">https://mken.live</a> أو أي نطاق فرعي (مثل <span dir="ltr">*.mken.live</span>) أو بتسجيل الدخول — بما في ذلك عبر حساب Google — فإنك توافق على هذه الشروط وعلى <a href="/privacy">سياسة الخصوصية</a>. إذا كنت تستخدم المنصة نيابةً عن منشأة، فإنك تقرّ بأنك مخوّل بإلزام تلك المنشأة.</p>
  <h2>1. الخدمة</h2>
  <p>مكّن منصة تقنية لتقديم صفحات تعريفية ومواقع للأعمال، وخدمات الحجز والطلبات والفوترة الإلكترونية وواتساب CRM وربط أدوات Google حسب الباقة المفعّلة. باقة «صفحة ويب» مخصصة لصفحة تعريفية عامة فقط دون أي خدمات إضافية على نطاق فرعي mken.live ولا تشمل الخدمات التشغيلية (مثل الحجز أو الطابور أو الفواتير أو المتجر أو أتمتة واتساب). قد تتغيّر الميزات أو تُضاف حدود استخدام حسب الاشتراك.</p>
  <h2>2. الحساب والمصادقة</h2>
  <ul>
    <li>يجب أن تكون البيانات صحيحة ومحدّثة، وأن يكون عمرك 18 عاماً فأكثر.</li>
    <li>أنت مسؤول عن سرية بيانات الدخول وعن النشاط الصادر من حسابك.</li>
    <li>عند اختيار «الدخول بحساب Google»، نستخدم بيانات Google فقط للمصادقة وإنشاء الحساب كما هو موضّح في سياسة الخصوصية.</li>
    <li>يجوز لنا تعليق أو إنهاء حساب يُستخدم بشكل مخالف أو يهدد أمن المنصة.</li>
  </ul>
  <h2>3. ربط خدمات Google</h2>
  <p>ربط Google Business Profile أو Google Ads اختياري ويتطلب موافقتك الصريحة في شاشة موافقة Google. أنت تصرّح لمكّن بالوصول إلى البيانات ضمن الصلاحيات التي وافقت عليها فقط، لإدارة ملفك أو حملاتك نيابةً عنك. تبقى مالكاً لحساب Google ولبيانات نشاطك. يمكنك إلغاء الربط في أي وقت من لوحة مكّن أو من إعدادات حساب Google. مكّن ليست شركة Google ولا تمثّل Google.</p>
  <h2>4. محتوى العميل ومواقع المستأجرين</h2>
  <p>تبقى مالكاً للمحتوى الذي ترفعه (نصوص، صور، بيانات نشاط). تمنح مكّن ترخيصاً غير حصري لعرض هذا المحتوى وتشغيل الخدمة (بما في ذلك النطاقات الفرعية والنطاقات المخصصة). تلتزم بعدم رفع محتوى غير نظامي أو منتهك لحقوق الغير، وبأنك مخوّل بنشر بيانات النشاط التجاري التي تدخلها.</p>
  <h2>5. التجربة والاشتراك والمدفوعات وسياسة الاسترداد</h2>
  <p>قد تُتاح فترة تجربة مجانية محدودة حسب الباقة المختارة دون أي رسوم خلال فترة التجربة، وتبدأ الفوترة فقط عند قيام المشترك بالترقية أو الاشتراك في باقة مدفوعة. بعد انتهاء التجربة قد تُقيَّد الميزات المدفوعة أو يتحول الحساب حسب الباقة. الأسعار تُعرض بالريال السعودي ما لم يُذكر خلاف ذلك؛ باقة «صفحة ويب» بسعر ${SAVER_PRICE_DISPLAY_AR}، وتُعرض تفاصيل الضريبة لبقية الباقات في صفحة الأسعار. تُعالَج المدفوعات عبر مزوّد دفع مرخّص.</p>
  <p><strong>إلغاء الاشتراك السنوي:</strong> يؤدي إلغاء الاشتراك السنوي إلى إيقاف التجديد التلقائي عند نهاية الفترة السنوية المدفوعة الحالية، وتبقى الخدمة مفعّلة ومتاحة حتى نهاية تلك الفترة. <strong>سياسة الاسترداد:</strong> يحق للمشترك استرداد كامل المبلغ خلال 7 أيام من الاشتراك الأول في حال عدم الاستخدام، باستثناء الدومين الخاص المُفعّل أو الطلبات المخصصة. للاطلاع على التفاصيل الكاملة وإجراءات تقديم الطلب راجع <a href="/refund">سياسة الاسترجاع</a>.</p>
  <h2>6. الاستخدام المقبول</h2>
  <p>يُحظر: إساءة استخدام واجهات البرمجة، محاولة اختراق المنصة، إرسال رسائل عشوائية عبر واتساب أو البريد، انتحال صفة الغير، أو استخدام بيانات Google أو بيانات العملاء بما يخالف موافقة المستخدم أو أنظمة المملكة. أنت المسؤول عن امتثال رسائلك لأنظمة الاتصالات والتجارة الإلكترونية.</p>
  <h2>7. إخلاء المسؤولية وحدود الضمان</h2>
  <p>تُقدَّم الخدمة «كما هي». لا نضمن تصديراً دائماً على خرائط Google أو نتائج إعلانية معيّنة أو خلو الخدمة من الانقطاع؛ ذلك يعتمد على أطراف ثالثة (Google، واتساب، شبكة الاتصال) وعلى اكتمال بياناتك. إلى أقصى حد يسمح به نظام المملكة، لا تتحمل مكّن مسؤولية أضرار غير مباشرة أو فوات منفعة ناشئة عن استخدام المنصة أو توقفها.</p>
  <h2>8. الملكية الفكرية</h2>
  <p>اسم مكّن وشعاره وواجهة المنصة والكود ملك لمشغّل المنصة (وثيقة عمل حر رقم: <span dir="ltr">${FREELANCE_DOCUMENT_NUMBER}</span>). لا يجوز نسخ المنصة أو إعادة بيعها كخدمة منافسة دون إذن مكتوب.</p>
  <h2>9. إنهاء الخدمة</h2>
  <p>يمكنك التوقف عن الاستخدام وحذف الحساب وفق سياسة الخصوصية. يجوز لنا إنهاء الوصول عند الإخلال الجوهري بهذه الشروط أو عند عدم سداد المستحقات. بعد الإنهاء نتوقف عن استخدام رموز Google ونحذف البيانات التشغيلية وفق سياسة الخصوصية والالتزامات النظامية.</p>
  <h2>10. القانون والاختصاص</h2>
  <p>تخضع هذه الشروط لأنظمة المملكة العربية السعودية. يُسعى لحل النزاع ودياً أولاً، ثم تكون الجهة القضائية المختصة في المملكة هي صاحبة الاختصاص.</p>
  <h2>11. الفوترة الإلكترونية والامتثال الضريبي (هيئة الزكاة والضريبة والجمارك - ZATCA)</h2>
  <p>يتحمل كل تاجر أو مشترك المسؤولية الكاملة والمنفردة عن إصدار وربط وتجديد وصيانة شهادات الفوترة الإلكترونية الخاصة بمنشأته (<span dir="ltr">CSID</span>) لدى هيئة الزكاة والضريبة والجمارك (<span dir="ltr">ZATCA</span>)، وكذلك عن صحة بياناته الضريبية (مثل الرقم الضريبي والسجل التجاري ونسب الضريبة) وعن امتثاله الضريبي الكامل أمام الجهات المختصة. توفر منصة مكّن الأدوات التقنية المساعدة حسب الباقة المفعّلة ولا تتحمل أي مسؤولية عن تقصير المشترك في إصدار الشهادات أو الإقرار الضريبي.</p>
  <h2>12. التواصل</h2>
  <p><a href="mailto:info@mken.live">info@mken.live</a> · واتساب <a href="https://wa.me/966543530333" dir="ltr">+966 54 353 0333</a>.</p>
</article>
<hr>
<article id="en" lang="en" dir="ltr">
  <p class="lp-legal__kicker">Terms of Service · Last updated: 27 December 2026</p>
  <h1>Mken Terms of Service</h1>
  <p>By using <a href="https://mken.live">https://mken.live</a>, any subdomain (such as *.mken.live), or by signing in — including with Google — you agree to these Terms and to the <a href="/privacy">Privacy Policy</a>. If you use the platform on behalf of a business, you represent that you are authorized to bind that business.</p>
  <h2>1. The service</h2>
  <p>Mken provides business profile pages and websites, plus booking, orders, e-invoicing, WhatsApp CRM, and optional Google tools according to the active plan. The Web Page plan provides a public profile page only on a mken.live subdomain with no additional services and does not include operational services (such as booking, queue, invoicing, online orders, or WhatsApp automation). Features and usage limits depend on the active plan.</p>
  <h2>2. Accounts and authentication</h2>
  <ul>
    <li>You must provide accurate information and be at least 18 years old.</li>
    <li>You are responsible for account credentials and for activity under your account.</li>
    <li>If you choose “Sign in with Google”, we use Google data only for authentication and account creation, as described in the Privacy Policy.</li>
    <li>We may suspend or terminate an account used in violation of these Terms or in a way that threatens platform security.</li>
  </ul>
  <h2>3. Connecting Google services</h2>
  <p>Connecting Google Business Profile or Google Ads is optional and requires your explicit consent on Google’s OAuth screen. You authorize Mken to access data only within the scopes you approve, to manage your listing or campaigns on your behalf. You remain the owner of your Google account and business data. You may disconnect at any time in Mken or in your Google Account settings. Mken is not Google and does not represent Google.</p>
  <h2>4. Customer content and tenant sites</h2>
  <p>You retain ownership of content you upload (text, images, business data). You grant Mken a non-exclusive licence to host and display that content to operate the service (including subdomains and custom domains). You must not upload unlawful content or content that infringes others’ rights, and you must be authorized to publish the business information you enter.</p>
  <h2>5. Trials, subscriptions, payments, and refund policy</h2>
  <p>A limited free trial may be offered depending on the selected plan with no charge during the trial period; billing starts only when the subscriber upgrades or subscribes to a paid plan. After the trial ends, paid features may be restricted or the account may convert according to the plan. Prices are in Saudi riyals unless stated otherwise; the Web Page plan is ${SAVER_PRICE_DISPLAY_EN}, and VAT details for other plans are shown on the Pricing page. Payments are processed by a licensed payment provider.</p>
  <p><strong>Annual subscription cancellation:</strong> Cancelling an annual subscription stops automatic renewal at the end of the current paid annual period, and the service remains active until the end of that period. <strong>Refund policy:</strong> full refund within 7 days of first subscription if unused, except activated custom domain or custom request. For full details and request steps, see our <a href="/refund">Refund Policy</a>.</p>
  <h2>6. Acceptable use</h2>
  <p>You must not abuse APIs, attempt to compromise the platform, send spam via WhatsApp or email, impersonate others, or use Google or customer data beyond user consent or Saudi law. You are responsible for the legality of your own messages under communications and e-commerce rules.</p>
  <h2>7. Disclaimers</h2>
  <p>The service is provided “as is”. We do not guarantee permanent ranking on Google Maps, specific ad results, or uninterrupted availability; those depend on third parties (Google, WhatsApp, networks) and on the completeness of your data. To the maximum extent permitted under Saudi law, Mken is not liable for indirect damages or lost profits arising from use or interruption of the platform.</p>
  <h2>8. Intellectual property</h2>
  <p>The Mken name, logo, interface, and software are owned by the platform operator (Freelance Work Document No. <span dir="ltr">${FREELANCE_DOCUMENT_NUMBER}</span>). You may not copy or resell the platform as a competing service without written permission.</p>
  <h2>9. Termination</h2>
  <p>You may stop using the service and request account deletion under the Privacy Policy. We may terminate access for material breach or non-payment. After termination we stop using Google tokens and delete operational data as described in the Privacy Policy and legal retention duties.</p>
  <h2>10. Governing law</h2>
  <p>These Terms are governed by the laws of the Kingdom of Saudi Arabia. Parties will first attempt an amicable resolution; competent Saudi courts then have jurisdiction.</p>
  <h2>11. E-Invoicing (ZATCA) and Tax Compliance</h2>
  <p>Each merchant or subscriber is solely responsible for issuing, linking, renewing, and maintaining their own ZATCA e-invoicing certificates (<code>CSID</code>) with the Zakat, Tax and Customs Authority (ZATCA), as well as for the accuracy of their tax information (including VAT number, commercial registration, and applicable tax rates) and their own tax compliance. Mken provides technical tools according to the active plan and bears no liability for a merchant’s failure to obtain or maintain valid ZATCA certificates or fulfill tax obligations.</p>
  <h2>12. Contact</h2>
  <p><a href="mailto:info@mken.live">info@mken.live</a> · WhatsApp <a href="https://wa.me/966543530333">+966 54 353 0333</a>.</p>
</article>
`;

export const refundHtml = `
<article id="ar" lang="ar" dir="rtl">
  <p class="lp-legal__kicker">سياسة الاسترجاع والاسترداد · آخر تحديث: 27 ديسمبر 2026</p>
  <h1>سياسة الاسترجاع والاسترداد لمنصة مكّن</h1>
  <p>توضّح هذه الصفحة شروط الاسترداد وإلغاء الاشتراكات والتجربة المجانية لاشتراكات منصة <strong>مكّن</strong> (<a href="https://mken.live">https://mken.live</a>) التي يشغّلها مشغّل المنصة (وثيقة عمل حر رقم: <span dir="ltr">${FREELANCE_DOCUMENT_NUMBER}</span>).</p>
  <h2>1. ضمان الاسترداد خلال 7 أيام</h2>
  <p>يحق للمشترك استرداد كامل المبلغ خلال 7 أيام من الاشتراك الأول في حال عدم الاستخدام، باستثناء الدومين الخاص المُفعّل أو الطلبات المخصصة.</p>
  <ul>
    <li>يسري الاسترداد الكامل على الاشتراك المدفوع الأول خلال 7 أيام ميلادية من تاريخ السداد بشرط عدم استخدام الخدمة التشغيلية أو تفعيل المزايا المدفوعة.</li>
    <li>تُستثنى من الاسترداد رسوم الدومين الخاص (النطاق المستقل) بعد تسجيله أو تفعيله، وكذلك الطلبات المخصصة أو أعمال الإعداد المنفّذة بناءً على طلب المشترك.</li>
  </ul>
  <h2>2. كيفية طلب الاسترداد والمدة الزمنية</h2>
  <p>لتقديم طلب استرداد، يُرجى التواصل مع فريق الدعم عبر إحدى القنوات الرسمية التالية مع تزويدنا بتفاصيل الحساب أو رقم الطلب/الفاتورة:</p>
  <ul>
    <li>البريد الإلكتروني الرسمي: <a href="mailto:info@mken.live">info@mken.live</a></li>
    <li>واتساب الدعم الرسمي: <a href="https://wa.me/966543530333" dir="ltr">+966 54 353 0333</a></li>
  </ul>
  <p>تتم مراجعة طلبات الاسترداد خلال <strong>3 أيام عمل</strong> من استلام الطلب مكتملاً. وعند الموافقة، يُعاد المبلغ إلى <strong>وسيلة الدفع الأصلية</strong> خلال <strong>7 إلى 14 يوم عمل</strong> بحسب سياسة البنك ومزوّد بوابة الدفع.</p>
  <h2>3. إلغاء الاشتراك السنوي</h2>
  <p>يمكن للمشترك إلغاء اشتراكه السنوي في أي وقت قبل موعد التجديد. يؤدي الإلغاء إلى <strong>إيقاف التجديد التلقائي</strong> عند نهاية الفترة السنوية المدفوعة الحالية، وتبقى الخدمة مفعّلة ومتاحة بالكامل حتى نهاية تلك الفترة المدفوعة دون أي رسوم إضافية.</p>
  <h2>4. الفترة التجريبية المجانية</h2>
  <p>لا يتم تحصيل أي رسوم خلال الفترة التجريبية المجانية. تبدأ الفوترة وتحصيل الرسوم فقط عندما يختار المشترك الترقية أو الاشتراك في إحدى الباقات المدفوعة.</p>
  <h2>5. التواصل</h2>
  <p>للاستفسارات المتعلقة بالاسترداد أو الفوترة: <a href="mailto:info@mken.live">info@mken.live</a> · واتساب <a href="https://wa.me/966543530333" dir="ltr">+966 54 353 0333</a>.</p>
  <p>انظر أيضاً: <a href="/terms">شروط الخدمة</a> · <a href="/privacy">سياسة الخصوصية</a>.</p>
</article>
<hr>
<article id="en" lang="en" dir="ltr">
  <p class="lp-legal__kicker">Refund Policy · Last updated: 27 December 2026</p>
  <h1>Mken Refund Policy</h1>
  <p>This page explains the refund, subscription cancellation, and free-trial terms for subscriptions on <strong>Mken</strong> (<a href="https://mken.live">https://mken.live</a>), operated by the platform operator (Freelance Work Document No. <span dir="ltr">${FREELANCE_DOCUMENT_NUMBER}</span>).</p>
  <h2>1. 7-day full refund guarantee</h2>
  <p>Subscribers are entitled to a full refund within 7 days of first subscription if unused, except activated custom domain or custom request.</p>
  <ul>
    <li>The full refund applies to the first paid subscription within 7 calendar days of payment provided the paid service has not been used.</li>
    <li>Activated custom domains and custom requests or bespoke setup work already performed are excluded from refunds.</li>
  </ul>
  <h2>2. How to request a refund and processing timelines</h2>
  <p>To request a refund, contact our support team through either official channel and include your account and order/invoice details:</p>
  <ul>
    <li>Official email: <a href="mailto:info@mken.live">info@mken.live</a></li>
    <li>Official WhatsApp support: <a href="https://wa.me/966543530333">+966 54 353 0333</a></li>
  </ul>
  <p>Refund requests are reviewed within <strong>3 business days</strong>. Approved refunds are returned to the <strong>original payment method</strong> within <strong>7–14 business days</strong>, depending on your bank and the payment gateway.</p>
  <h2>3. Annual subscription cancellation</h2>
  <p>You may cancel an annual subscription at any time before renewal. Cancelling stops <strong>automatic renewal</strong> at the end of the current paid annual period, and the service remains active until the end of that paid period.</p>
  <h2>4. Free trial</h2>
  <p>There is no charge during the free trial. Billing starts only when the subscriber upgrades or subscribes to a paid plan.</p>
  <h2>5. Contact</h2>
  <p>For refund or billing questions: <a href="mailto:info@mken.live">info@mken.live</a> · WhatsApp <a href="https://wa.me/966543530333">+966 54 353 0333</a>.</p>
  <p>See also: <a href="/terms">Terms of Service</a> · <a href="/privacy">Privacy Policy</a>.</p>
</article>
`;

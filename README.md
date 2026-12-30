# منصة مكِّن — Multi-Activity Platform

**المستودع:** [github.com/abdulelahalmussabi/Mken](https://github.com/abdulelahalmussabi/Mken)

مشروع منفصل عن `de7me` (الموقع الأصلي). يدعم **أنشطة رئيسية** متعددة مع **خدمات فرعية** وواجهات مختلفة لكل نشاط.

## الأنشطة الحالية

| النشاط | الواجهة | الخدمات |
|--------|---------|---------|
| 🔧 **التشغيل والصيانة** | field-service (فني متنقل) | 8 خدمات — مكيفات، سباكة، كهرباء |
| 💻 **الحاسب والتقنية** | project-based (مشاريع رقمية) | 8 خدمات incl. **واتساب CRM** |
| 🖥️ **صيانة الحاسب والشبكات** | field-service (IT متنقل) | 6 خدمات — PC، لابتوب، شبكات، بيانات |
| 🧹 **النظافة والتعقيم** | field-service (فرق نظافة) | 5 خدمات — منازل، مكاتب، سجاد، تعقيم |
| 🎨 **التشطيب والديكور** | field-service (تشطيب) | 5 خدمات — دهانات، نجارة، بلاط، مطابخ |
| 🛡️ **الأمن والمراقبة** | field-service (أمن) | 6 خدمات — كاميرات، إنذار، تحكم دخول |
| 🎓 **التدريب والتأهيل** | project-based (دورات) | 5 دورات — حاسب، Office، أمن سيبراني |
| 💈 **صالونات الحلاقة** | appointment-based (حجز) | 8 خدمات — حلاقة، لحية، صبغ، منزلية |
| 🚗 **مغاسل السيارات** | appointment-based (حجز) | 6 خدمات — غسيل سريع، كامل، متنقل |
| 🏥 **الخدمات الطبية** | appointment-based (حجز) | 6 — كشف، تمريض، تحاليل، عن بُعد |
| 🧖 **سبا ومساج** | appointment-based | 6 |
| 🏋️ **رياضة ولياقة** | appointment-based | 5 |
| 🐾 **بيطري** | appointment-based | 5 |
| 🍽️ **مطاعم** | appointment-based | 4 |
| ⚖️ **استشارات** | appointment-based | 5 |
| 📸 **تصوير** | appointment-based | 5 |
| 📚 **دروس خصوصية** | appointment-based | 6 |

> **21 نشاطاً** · **~123 خدمة** · [DEV_PLAN.md](DEV_PLAN.md)

## التشغيل المحلي

```powershell
cd mken
python -m http.server 8080
```

ثم افتح: http://localhost:8080

## لوحة الإدارة

- الرابط: `/admin.html`
- رمز الدخول: يُحدَّد عبر متغير البيئة `ADMIN_PIN` في Vercel (انظر [DEPLOYMENT.md](DEPLOYMENT.md))
- **ملاحظة أمنية:** لا يُحفظ الرمز في الكود المصدري. يُحقَّق منه سحابياً في كل مرة.

## الهيكل

```
mken/
├── js/
│   ├── activities-catalog.js      ← الأنشطة الرئيسية
│   ├── services-catalog.js        ← الخدمات (مرتبطة بـ activityId)
│   ├── content-templates/         ← محتوى كل نشاط
│   ├── ui-profiles/               ← قوالب الواجهة
│   ├── services-store.js          ← enabledActivities + enabled
│   ├── site.js                    ← عرض ديناميكي
│   └── admin.js                   ← إدارة هرمية
├── book.html                      ← حجز مواعيد متعدد الأنشطة
├── DEV_PLAN.md                    ← خطة التطوير الموحدة
└── data/config.json
```


## الإعداد الافتراضي

- **21 نشاطاً** — **12 نشاط حجز** (`appointment-based`) + 5 ميداني + 3 مشاريع + 1 تجارة
- النشاط البارز: **صالونات الحلاقة**
- صفحة الحجز: `/book.html?activity=barber-salon`
- أوقات العمل: 9 ص — 10 م، 7 أيام، 3 حجوزات لكل slot

## حجز المواعيد

```
/book.html                    ← النشاط البارز
/book.html?activity=car-care  ← مغاسل السيارات
/book.html?activity=restaurant  ← مطاعم (عدد أشخاص)
/book.html?activity=spa-wellness ← سبا
```

الواجهة `appointment-based` — العميل يحضر للموقع (أو يحدد عنوان للخدمات المتنقلة).
مدة الموعد (`slotDuration`) تختلف حسب النشاط والخدمة (20–120 دقيقة).

## كل المحتوى قابل للتعديل

من لوحة الإدارة (`/admin.html`) يمكن تعديل:

| القسم | ما يمكن تعديله |
|--------|----------------|
| **العلامة** | اسم المنشأة، الشعار الفرعي، Logo |
| **التواصل** | جوال، واتساب، إنستغرام، وغيرها |
| **النشاط** | الاسم، الأيقونة، الوصف، صورة Hero، زر CTA |
| **الواجهة** | Hero، إحصائيات، مميزات، من نحن، خطوات، FAQ، SEO |
| **كل خدمة** | الاسم، الوصف، المميزات، الأيقونة |

ملفات القوالب الافتراضية (`activities-catalog.js`) — العرض الفعلي يأتي من `config.json`.


- لا يُعدَّل أي ملف في المجلد الأب `de7me/`
- صيانة الحاسب الآلي **منشطة مستقلة** (`it-support`) — منفصلة عن الصيانة المنزلية والتقنية الرقمية
- النظافة والتشطيب **أنشطة مستقلة** بمحتوى وواجهة مخصصة
- الكاميرات والمنزل الذكي **في نشاط الأمن** (`security`) — منفصل عن الصيانة العامة
- التدريب (`training`) يستخدم واجهة project-based مع قسم «أعمالنا» للدورات
- **أنشطة الحجز** (`appointment-based`): 10 أنشطة — صالون، سيارات، طبي، سبا، لياقة، بيطري، مطاعم، استشارات، تصوير، دروس
- تفعيل/تعطيل على مستويين: نشاط ← خدمات

## تحضير فيديوهات خلفية الواجهة (Seamless Loop Hero Videos)

الطريقة الافتراضية لتحضير فيديوهات خلفية الواجهة (Full-Bleed Looping Hero Videos) في منصة **Mken** هي السكربت المدمج `scripts/prepare-hero-video.mjs` (يستخدم `ffmpeg` و `ffprobe` بدون أي حزم إضافية، ويعمل على Linux و Windows).

عند رفع أي `heroVideoUrl` أو `heroVideoMobileUrl` لمتجر، تعمل الواجهة تلقائياً كفيديو خلفية كاملة متكرر افتراضياً مع صورة غلاف WebP (`poster`) واستجابة تلقائية لـ `prefers-reduced-motion` و `Save-Data`.

### اختيار نمط التكرار (Boomerang vs Crossfade)

- **`boomerang` (الافتراضي):** يشغّل المقطع للأمام ثم بالعكس مع قص إطارات الحدود المكررة عند نقطة الانعكاس وبداية الحلقة لمنع أي توقف لحظي. مثالي للقطات البطيئة، تحريك الكاميرا، الشعارات المتحركة، أو المشاهد المحيطة.
- **`crossfade`:** يمزج آخر `--fade` ثانية مع أول `--fade` ثانية عبر `xfade=transition=fade` لإخفاء نقطة الالتحام بسلاسة. مثالي للحركة المستمرة باتجاه واحد (مثل صبّ القهوة، الشواء، حركة السير، أو المشي).

### أمثلة التشغيل

```bash
# النمط الافتراضي (boomerang)، حجم مستهدف ≤ 1.0 MB، عرض 1280px، 24fps، بدون صوت، مع استخراج poster.webp تلقائياً
node scripts/prepare-hero-video.mjs --input raw-hero.mp4 --output mkn-theme/public/tenant/hero.mp4

# نمط crossfade بانتقال 0.8 ثانية وحجم مستهدف 1.2 MB
node scripts/prepare-hero-video.mjs --input raw-hero.mp4 --output mkn-theme/public/tenant/hero.mp4 --mode crossfade --fade 0.8 --max-size-mb 1.2

# فيديو جوال مخصص بعرض 720px ومسار غلاف محدد
node scripts/prepare-hero-video.mjs --input raw-mobile.mp4 --output mkn-theme/public/tenant/hero-mobile.mp4 --poster mkn-theme/public/tenant/hero-mobile-poster.webp --width 720 --max-size-mb 0.8
```

لعرض جميع الخيارات:

```bash
node scripts/prepare-hero-video.mjs --help
```

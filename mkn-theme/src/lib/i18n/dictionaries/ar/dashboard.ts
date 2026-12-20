export const dashboardAr = {
  "dashboard.title": "لوحة التاجر",
  "dashboard.welcome": "مرحباً، {name}",
  "dashboard.nav.overview": "نظرة عامة",
  "dashboard.nav.requests": "الطلبات",
  "dashboard.nav.messages": "الرسائل",
  "dashboard.nav.profile": "الملف الشخصي",
  "dashboard.nav.themes": "الواجهات والمناسبات",
  "dashboard.ownedStores": "متاجرك المفعّلة",
  "dashboard.openAdmin": "فتح لوحة الإدارة",
  "dashboard.openStorefront": "عرض الواجهة",
  "dashboard.newRequest": "طلب جديد",
  "dashboard.noRequests": "لا توجد طلبات مسجلة حتى الآن",
  "dashboard.noMessages": "لا توجد رسائل حتى الآن",
  "dashboard.sendMessage": "إرسال رسالة",
  "dashboard.profile.title": "بيانات الحساب واللغة",
  "dashboard.profile.language": "لغة الواجهة المفضلة",
  "dashboard.profile.languageHint": "تُحفظ لغة حسابك وتنطبق تلقائياً على جميع الصفحات.",
} as const;

export type DashboardKey = keyof typeof dashboardAr;

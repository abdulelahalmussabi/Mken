"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import {
  Coffee,
  Car,
  Clock,
  Sparkles,
  CheckCircle2,
  Plus,
  Minus,
  ShoppingBag,
  Award,
  Flame,
  Snowflake,
  BellRing,
  ChefHat,
  ArrowRight,
  RotateCcw,
  MapPin,
} from "lucide-react";

type CategoryId = "all" | "featured" | "hot-cold" | "drip" | "combos";

interface MenuItem {
  id: string;
  name: string;
  shortDesc: string;
  basePrice: number;
  category: Exclude<CategoryId, "all">;
  badge?: string;
  tempOptions: ("بارد" | "حار")[];
  supportsMilk?: boolean;
  prepSeconds: number;
}

interface CartItem {
  key: string;
  item: MenuItem;
  temp: "بارد" | "حار";
  size: "صغير" | "وسط" | "كبير";
  milk: string;
  ice: string;
  sugar: string;
  extraShot: boolean;
  qty: number;
  unitPrice: number;
}

interface LiveOrder {
  code: string;
  pickupType: "car" | "walk";
  carPlate: string;
  carColor: string;
  etaMinutes: number;
  arrivedAtWindow: boolean;
  status: "received" | "preparing" | "ready" | "handed";
  items: CartItem[];
  total: number;
  createdAt: string;
}

const MENU_ITEMS: MenuItem[] = [
  {
    id: "cafe-today-coffee",
    name: "قهوة اليوم المختصة",
    shortDesc: "محصول إثيوبي محمّص يومياً — جاهز عند الشباك خلال 60 ثانية",
    basePrice: 12,
    category: "featured",
    badge: "الأسرع 60ث",
    tempOptions: ["حار", "بارد"],
    supportsMilk: false,
    prepSeconds: 60,
  },
  {
    id: "cafe-spanish-latte",
    name: "سبانش لاتيه",
    shortDesc: "إسبريسو مزدوج مع حليب مكثف محلى ومزيج كريمي غني",
    basePrice: 19,
    category: "featured",
    badge: "الأكثر طلباً",
    tempOptions: ["بارد", "حار"],
    supportsMilk: true,
    prepSeconds: 90,
  },
  {
    id: "cafe-iced-v60",
    name: "آيس دريب V60",
    shortDesc: "تقطير يدوي بارد أو حار بإيحاءات فاكهية متوازنة",
    basePrice: 21,
    category: "drip",
    tempOptions: ["بارد", "حار"],
    supportsMilk: false,
    prepSeconds: 150,
  },
  {
    id: "cafe-flat-white",
    name: "فلات وايت / لاتيه",
    shortDesc: "شوت إسبريسو متوازن مع رغوة حليب مخملية ناعمة",
    basePrice: 17,
    category: "hot-cold",
    tempOptions: ["حار", "بارد"],
    supportsMilk: true,
    prepSeconds: 80,
  },
  {
    id: "cafe-matcha-latte",
    name: "ماتشا لاتيه ياباني",
    shortDesc: "ماتشا احتفالي مخفوق طازجاً مع اختيارك من الحليب",
    basePrice: 22,
    category: "hot-cold",
    badge: "جديد",
    tempOptions: ["بارد", "حار"],
    supportsMilk: true,
    prepSeconds: 95,
  },
  {
    id: "cafe-morning-combo",
    name: "كومبو الدوام (قهوة + كرواسون)",
    shortDesc: "قهوة اليوم أو لاتيه + كرواسون زبدة فرنسية طازج",
    basePrice: 24,
    category: "combos",
    badge: "وفر 20%",
    tempOptions: ["حار", "بارد"],
    supportsMilk: true,
    prepSeconds: 90,
  },
  {
    id: "cafe-gathering-box",
    name: "بوكس قهوة الجمعات (1 لتر)",
    shortDesc: "يكفي 8 أشخاص شامل الأكواب والسكر والمناديل",
    basePrice: 69,
    category: "combos",
    tempOptions: ["حار", "بارد"],
    supportsMilk: false,
    prepSeconds: 300,
  },
];

const SIZE_DELTA: Record<"صغير" | "وسط" | "كبير", number> = {
  صغير: 0,
  وسط: 3,
  كبير: 5,
};

const MILK_OPTIONS = [
  { label: "حليب عادي", delta: 0 },
  { label: "قليل الدسم", delta: 0 },
  { label: "حليب شوفان", delta: 4 },
  { label: "حليب لوز", delta: 4 },
];

const ICE_OPTIONS = ["ثلج عادي", "ثلج خفيف", "بدون ثلج"];
const SUGAR_OPTIONS = ["سكر عادي", "سكر خفيف", "بدون سكر"];

const STATUS_LABELS: Record<LiveOrder["status"], { label: string; color: string }> = {
  received: { label: "تم الاستلام", color: "bg-sky-500/15 text-sky-300 border-sky-500/30" },
  preparing: { label: "جاري التحضير", color: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  ready: { label: "جاهز عند الشباك", color: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
  handed: { label: "تم التسليم", color: "bg-slate-500/15 text-slate-300 border-slate-500/30" },
};

export default function DriveThruCafePrototypePage() {
  const [viewMode, setViewMode] = useState<"customer" | "kds">("customer");
  const [category, setCategory] = useState<CategoryId>("all");
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);

  // Modifier state
  const [temp, setTemp] = useState<"بارد" | "حار">("بارد");
  const [size, setSize] = useState<"صغير" | "وسط" | "كبير">("وسط");
  const [milk, setMilk] = useState("حليب عادي");
  const [ice, setIce] = useState("ثلج عادي");
  const [sugar, setSugar] = useState("سكر عادي");
  const [extraShot, setExtraShot] = useState(false);

  // Cart & Pickup state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [pickupType, setPickupType] = useState<"car" | "walk">("car");
  const [carPlate, setCarPlate] = useState("أ ب ج 4521");
  const [carColor, setCarColor] = useState("كامري أبيض");
  const [etaMinutes, setEtaMinutes] = useState(5);

  // Loyalty & Orders state
  const [stamps, setStamps] = useState(7);
  const [orders, setOrders] = useState<LiveOrder[]>([
    {
      code: "W-104",
      pickupType: "car",
      carPlate: "د هـ و 8812",
      carColor: "لكزس أسود",
      etaMinutes: 2,
      arrivedAtWindow: true,
      status: "preparing",
      items: [
        {
          key: "seed-1",
          item: MENU_ITEMS[1],
          temp: "بارد",
          size: "كبير",
          milk: "حليب شوفان",
          ice: "ثلج خفيف",
          sugar: "سكر خفيف",
          extraShot: true,
          qty: 1,
          unitPrice: 32,
        },
      ],
      total: 32,
      createdAt: "قبل دقيقة",
    },
  ]);

  const filteredMenu = useMemo(
    () => (category === "all" ? MENU_ITEMS : MENU_ITEMS.filter((i) => i.category === category)),
    [category]
  );

  const openCustomizer = (item: MenuItem) => {
    setSelectedItem(item);
    setTemp(item.tempOptions[0]);
    setSize("وسط");
    setMilk("حليب عادي");
    setIce("ثلج عادي");
    setSugar("سكر عادي");
    setExtraShot(false);
  };

  const computedUnitPrice = useMemo(() => {
    if (!selectedItem) return 0;
    const milkDelta = selectedItem.supportsMilk
      ? MILK_OPTIONS.find((m) => m.label === milk)?.delta || 0
      : 0;
    return selectedItem.basePrice + SIZE_DELTA[size] + milkDelta + (extraShot ? 4 : 0);
  }, [selectedItem, size, milk, extraShot]);

  const addToCart = () => {
    if (!selectedItem) return;
    const key = `${selectedItem.id}|${temp}|${size}|${milk}|${ice}|${sugar}|${extraShot}`;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + 1 };
        return next;
      }
      return [
        ...prev,
        {
          key,
          item: selectedItem,
          temp,
          size,
          milk: selectedItem.supportsMilk ? milk : "بدون حليب",
          ice: temp === "بارد" ? ice : "حار",
          sugar,
          extraShot,
          qty: 1,
          unitPrice: computedUnitPrice,
        },
      ];
    });
    setSelectedItem(null);
  };

  const quickReorderUsual = () => {
    const usual: CartItem = {
      key: "usual-spanish",
      item: MENU_ITEMS[1],
      temp: "بارد",
      size: "وسط",
      milk: "حليب شوفان",
      ice: "ثلج خفيف",
      sugar: "بدون سكر",
      extraShot: false,
      qty: 1,
      unitPrice: 26,
    };
    setCart((prev) => {
      const exists = prev.find((c) => c.key === usual.key);
      if (exists) {
        return prev.map((c) => (c.key === usual.key ? { ...c, qty: c.qty + 1 } : c));
      }
      return [...prev, usual];
    });
  };

  const updateQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.key === key ? { ...c, qty: c.qty + delta } : c))
        .filter((c) => c.qty > 0)
    );
  };

  const cartTotal = useMemo(
    () => cart.reduce((sum, c) => sum + c.unitPrice * c.qty, 0),
    [cart]
  );

  const submitOrder = () => {
    if (cart.length === 0) return;
    const nextCode = `W-${105 + orders.length}`;
    const cupsAdded = cart.reduce((sum, c) => sum + c.qty, 0);
    const newOrder: LiveOrder = {
      code: nextCode,
      pickupType,
      carPlate: pickupType === "car" ? carPlate.trim() || "غير محدد" : "استلام مشياً",
      carColor: pickupType === "car" ? carColor.trim() || "سيارة" : "—",
      etaMinutes,
      arrivedAtWindow: etaMinutes === 0,
      status: "received",
      items: cart,
      total: cartTotal,
      createdAt: "الآن",
    };
    setOrders((prev) => [newOrder, ...prev]);
    setStamps((prev) => Math.min(10, prev + cupsAdded));
    setCart([]);
  };

  const markArrived = (code: string) => {
    setOrders((prev) =>
      prev.map((o) =>
        o.code === code
          ? {
              ...o,
              arrivedAtWindow: true,
              status: o.status === "received" ? "preparing" : o.status,
            }
          : o
      )
    );
  };

  const advanceOrderStatus = (code: string, nextStatus: LiveOrder["status"]) => {
    setOrders((prev) => prev.map((o) => (o.code === code ? { ...o, status: nextStatus } : o)));
  };

  const latestCustomerOrder = orders[0];

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100 font-sans" dir="rtl">
      <Navbar />

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-8 space-y-6">
        {/* Prototype Banner */}
        <div className="p-5 sm:p-6 rounded-3xl bg-gradient-to-l from-amber-500/15 via-orange-500/10 to-slate-900 border border-amber-500/30 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold">
              <Sparkles className="w-3.5 h-3.5" />
              <span>نموذج أولي تفاعلي — نشاط كافيه شباك (Drive-Thru)</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white flex items-center gap-2">
              <Coffee className="w-7 h-7 text-amber-400" />
              جرعة جميلة — شباك القهوة السريع
            </h1>
            <p className="text-xs text-slate-300 flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-amber-400" />
                شوران، المدينة المنورة
              </span>
              <span className="inline-flex items-center gap-1 text-emerald-400 font-bold">
                <Clock className="w-3.5 h-3.5" />
                مفتوح 24 ساعة
              </span>
              <span className="inline-flex items-center gap-1">
                <Car className="w-3.5 h-3.5 text-sky-400" />
                استلام من الشباك بالسيارة بدون انتظار
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setViewMode("customer")}
              className={`px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                viewMode === "customer"
                  ? "bg-amber-500 text-slate-950 shadow-lg"
                  : "bg-slate-900 border border-slate-700 text-slate-300 hover:border-amber-500/50"
              }`}
            >
              <ShoppingBag className="w-4 h-4" />
              واجهة العميل (الطلب السريع)
            </button>
            <button
              type="button"
              onClick={() => setViewMode("kds")}
              className={`px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                viewMode === "kds"
                  ? "bg-emerald-500 text-slate-950 shadow-lg"
                  : "bg-slate-900 border border-slate-700 text-slate-300 hover:border-emerald-500/50"
              }`}
            >
              <ChefHat className="w-4 h-4" />
              شاشة الباريستا (KDS)
              <span className="px-1.5 py-0.5 rounded-full bg-slate-950/30 text-[10px]">
                {orders.filter((o) => o.status !== "handed").length}
              </span>
            </button>
          </div>
        </div>

        {viewMode === "customer" ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left/Main Column: Loyalty + Quick Reorder + Menu */}
            <div className="lg:col-span-2 space-y-5">
              {/* Digital Stamp Card + 1-Tap Reorder */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-amber-300 flex items-center gap-1.5">
                      <Award className="w-4 h-4" />
                      بطاقة ولاء الشباك (برقم الجوال)
                    </span>
                    <span className="text-xs font-bold text-slate-300">{stamps} / 10 أكواب</span>
                  </div>
                  <div className="grid grid-cols-10 gap-1.5">
                    {Array.from({ length: 10 }).map((_, idx) => (
                      <div
                        key={idx}
                        className={`h-7 rounded-lg flex items-center justify-center text-[11px] font-bold border ${
                          idx < stamps
                            ? "bg-amber-500/20 border-amber-400 text-amber-300"
                            : "bg-slate-950 border-slate-800 text-slate-600"
                        }`}
                      >
                        {idx === 9 ? "🎁" : idx < stamps ? "☕" : idx + 1}
                      </div>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {stamps >= 10
                      ? "مبروك! كوبك القادم مجاناً عند الشباك 🎉"
                      : `متبقي ${10 - stamps} أكواب على مشروبك المجاني القادم`}
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col justify-between gap-3">
                  <div>
                    <p className="text-xs font-extrabold text-emerald-300 flex items-center gap-1.5">
                      <RotateCcw className="w-4 h-4" />
                      نفس طلبك المعتاد بلمسة واحدة
                    </p>
                    <p className="text-sm font-bold text-white mt-1">سبانش لاتيه بارد (وسط)</p>
                    <p className="text-[11px] text-slate-400">
                      حليب شوفان · ثلج خفيف · بدون سكر — 26 ريال
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={quickReorderUsual}
                    className="w-full py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-bold text-xs transition-all cursor-pointer"
                  >
                    + أضف طلبي المعتاد للسلة
                  </button>
                </div>
              </div>

              {/* Category Pills */}
              <div className="flex flex-wrap gap-2">
                {[
                  { id: "all", label: "الكل" },
                  { id: "featured", label: "الأكثر طلباً" },
                  { id: "hot-cold", label: "إسبريسو وماتشا" },
                  { id: "drip", label: "قهوة مقطرة V60" },
                  { id: "combos", label: "كومبو وبوكسات" },
                ].map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategory(cat.id as CategoryId)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      category === cat.id
                        ? "bg-amber-500 text-slate-950"
                        : "bg-slate-900 border border-slate-800 text-slate-300 hover:border-slate-600"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {/* Menu Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {filteredMenu.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-amber-500/40 transition-all flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-extrabold text-sm text-white">{item.name}</h3>
                        {item.badge && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 text-[10px] font-bold shrink-0">
                            {item.badge}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">{item.shortDesc}</p>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
                      <div>
                        <span className="text-sm font-black text-amber-400">{item.basePrice} ريال</span>
                        <span className="text-[10px] text-slate-500 mr-2">~{Math.ceil(item.prepSeconds / 60)} د</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openCustomizer(item)}
                        className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs transition-all cursor-pointer flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        تخصيص وإضافة
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right Column: Drive-Thru Cart + Live Window Tracker */}
            <div className="space-y-5">
              {/* Live Order Tracker */}
              {latestCustomerOrder && (
                <div className="p-5 rounded-3xl bg-slate-900 border border-emerald-500/30 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-white">
                      متابعة طلبك #{latestCustomerOrder.code}
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                        STATUS_LABELS[latestCustomerOrder.status].color
                      }`}
                    >
                      {STATUS_LABELS[latestCustomerOrder.status].label}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {latestCustomerOrder.pickupType === "car"
                      ? `🚗 ${latestCustomerOrder.carColor} · لوحة: ${latestCustomerOrder.carPlate}`
                      : "🚶 استلام مشياً من الشباك"}
                  </p>
                  {!latestCustomerOrder.arrivedAtWindow && latestCustomerOrder.status !== "handed" ? (
                    <button
                      type="button"
                      onClick={() => markArrived(latestCustomerOrder.code)}
                      className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                    >
                      <BellRing className="w-4 h-4" />
                      وصلت الشباك الآن (إشعار الباريستا)
                    </button>
                  ) : (
                    <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>تم إبلاغ الباريستا بوصولك — طلبك بأولوية الشباك!</span>
                    </div>
                  )}
                </div>
              )}

              {/* Cart & Pickup Card */}
              <div className="p-5 rounded-3xl bg-slate-900 border border-slate-800 space-y-4">
                <h2 className="font-extrabold text-sm text-white flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <ShoppingBag className="w-4 h-4 text-amber-400" />
                    سلة الطلب السريع
                  </span>
                  <span className="text-xs text-slate-400">{cart.length} صنف</span>
                </h2>

                {cart.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-6">
                    اختر مشروبك من القائمة أو أضف طلبك المعتاد بلمسة واحدة.
                  </p>
                ) : (
                  <div className="space-y-3 max-h-60 overflow-y-auto pl-1">
                    {cart.map((c) => (
                      <div
                        key={c.key}
                        className="p-3 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-white">
                            {c.item.name} ({c.temp} · {c.size})
                          </span>
                          <span className="text-xs font-extrabold text-amber-400">
                            {c.unitPrice * c.qty} ر.س
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-400">
                          {c.milk} · {c.ice} · {c.sugar}
                          {c.extraShot ? " · +شوت إسبريسو" : ""}
                        </p>
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => updateQty(c.key, -1)}
                            className="w-6 h-6 rounded-lg bg-slate-800 hover:bg-slate-700 flex items-center justify-center cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="text-xs font-bold">{c.qty}</span>
                          <button
                            type="button"
                            onClick={() => updateQty(c.key, 1)}
                            className="w-6 h-6 rounded-lg bg-slate-800 hover:bg-slate-700 flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Pickup Options */}
                <div className="pt-3 border-t border-slate-800 space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPickupType("car")}
                      className={`py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                        pickupType === "car"
                          ? "bg-amber-500/15 border-amber-400 text-amber-300"
                          : "bg-slate-950 border-slate-800 text-slate-400"
                      }`}
                    >
                      🚗 شباك السيارة
                    </button>
                    <button
                      type="button"
                      onClick={() => setPickupType("walk")}
                      className={`py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                        pickupType === "walk"
                          ? "bg-amber-500/15 border-amber-400 text-amber-300"
                          : "bg-slate-950 border-slate-800 text-slate-400"
                      }`}
                    >
                      🚶 استلام مشياً
                    </button>
                  </div>

                  {pickupType === "car" && (
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={carPlate}
                        onChange={(e) => setCarPlate(e.target.value)}
                        placeholder="رقم اللوحة"
                        className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-amber-500"
                      />
                      <input
                        type="text"
                        value={carColor}
                        onChange={(e) => setCarColor(e.target.value)}
                        placeholder="نوع/لون السيارة"
                        className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  )}

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">وقت الوصول للشباك:</span>
                    <div className="flex gap-1.5">
                      {[0, 5, 10].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setEtaMinutes(m)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                            etaMinutes === m
                              ? "bg-amber-500 text-slate-950"
                              : "bg-slate-950 border border-slate-800 text-slate-300"
                          }`}
                        >
                          {m === 0 ? "الآن" : `${m} د`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={submitOrder}
                  className="w-full py-3 rounded-2xl bg-gradient-to-l from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-extrabold text-sm disabled:opacity-40 cursor-pointer transition-all"
                >
                  تأكيد الطلب والدفع (Apple Pay / مدى) — {cartTotal} ريال
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* Barista KDS View */
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-white flex items-center gap-2">
                <ChefHat className="w-5 h-5 text-emerald-400" />
                شاشة تحضير الباريستا (Barista KDS) — شباك السيارات
              </h2>
              <span className="text-xs text-slate-400">
                يظهر كل طلب يرسله العميل هنا لحظياً مع بيانات السيارة والتخصيصات
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {orders.map((order) => (
                <div
                  key={order.code}
                  className={`p-5 rounded-3xl bg-slate-900 border space-y-4 ${
                    order.arrivedAtWindow
                      ? "border-emerald-500/60 ring-1 ring-emerald-500/20"
                      : "border-slate-800"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-lg font-black text-white">#{order.code}</span>
                      <span className="text-[11px] text-slate-400 mr-2">{order.createdAt}</span>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                        STATUS_LABELS[order.status].color
                      }`}
                    >
                      {STATUS_LABELS[order.status].label}
                    </span>
                  </div>

                  <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs flex items-center justify-between">
                    <span>
                      {order.pickupType === "car"
                        ? `🚗 ${order.carColor} (${order.carPlate})`
                        : "🚶 استلام مشياً"}
                    </span>
                    {order.arrivedAtWindow ? (
                      <span className="text-emerald-400 font-extrabold text-[11px]">عند الشباك الآن!</span>
                    ) : (
                      <span className="text-amber-300 text-[11px]">يصل خلال {order.etaMinutes} د</span>
                    )}
                  </div>

                  <div className="space-y-2">
                    {order.items.map((it) => (
                      <div key={it.key} className="text-xs border-r-2 border-amber-500 pr-2.5 space-y-0.5">
                        <p className="font-bold text-white">
                          {it.qty}× {it.item.name}{" "}
                          <span className={it.temp === "بارد" ? "text-sky-400" : "text-rose-400"}>
                            [{it.temp} · {it.size}]
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {it.milk} · {it.ice} · {it.sugar}
                          {it.extraShot ? " · +إسبريسو" : ""}
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => advanceOrderStatus(order.code, "preparing")}
                      className="py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[11px] font-bold cursor-pointer"
                    >
                      تحضير
                    </button>
                    <button
                      type="button"
                      onClick={() => advanceOrderStatus(order.code, "ready")}
                      className="py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[11px] font-bold cursor-pointer"
                    >
                      جاهز
                    </button>
                    <button
                      type="button"
                      onClick={() => advanceOrderStatus(order.code, "handed")}
                      className="py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold cursor-pointer"
                    >
                      سُلّم
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Footer CTA */}
        <div className="pt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 text-xs text-slate-400">
          <span>هذا نموذج أولي تفاعلي لنشاط «كافيه شباك» على منصة مكّن (mken.live).</span>
          <Link
            href="/register"
            className="inline-flex items-center gap-1.5 text-amber-400 hover:text-amber-300 font-bold"
          >
            سجّل نشاطك كافيه شباك الآن
            <ArrowRight className="w-4 h-4 rotate-180" />
          </Link>
        </div>
      </main>

      {/* Modifier Modal */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-700 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-white">{selectedItem.name}</h3>
                <p className="text-xs text-slate-400">{selectedItem.shortDesc}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="text-slate-400 hover:text-white text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Temp */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-300">الحرارة</label>
              <div className="grid grid-cols-2 gap-2">
                {selectedItem.tempOptions.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTemp(t)}
                    className={`py-2 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 cursor-pointer ${
                      temp === t
                        ? "bg-amber-500/20 border-amber-400 text-amber-300"
                        : "bg-slate-950 border-slate-800 text-slate-400"
                    }`}
                  >
                    {t === "بارد" ? <Snowflake className="w-3.5 h-3.5" /> : <Flame className="w-3.5 h-3.5" />}
                    {t}
                  </button>
                ))}
              </div>
            </div>

            {/* Size */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-300">الحجم</label>
              <div className="grid grid-cols-3 gap-2">
                {(["صغير", "وسط", "كبير"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSize(s)}
                    className={`py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                      size === s
                        ? "bg-amber-500/20 border-amber-400 text-amber-300"
                        : "bg-slate-950 border-slate-800 text-slate-400"
                    }`}
                  >
                    {s} {SIZE_DELTA[s] > 0 ? `(+${SIZE_DELTA[s]})` : ""}
                  </button>
                ))}
              </div>
            </div>

            {/* Milk */}
            {selectedItem.supportsMilk && (
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300">نوع الحليب</label>
                <div className="grid grid-cols-2 gap-2">
                  {MILK_OPTIONS.map((m) => (
                    <button
                      key={m.label}
                      type="button"
                      onClick={() => setMilk(m.label)}
                      className={`py-2 px-2 rounded-xl text-xs font-bold border cursor-pointer ${
                        milk === m.label
                          ? "bg-amber-500/20 border-amber-400 text-amber-300"
                          : "bg-slate-950 border-slate-800 text-slate-400"
                      }`}
                    >
                      {m.label} {m.delta > 0 ? `(+${m.delta} ر)` : ""}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Ice & Sugar */}
            <div className="grid grid-cols-2 gap-3">
              {temp === "بارد" && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300">الثلج</label>
                  <select
                    value={ice}
                    onChange={(e) => setIce(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                  >
                    {ICE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300">السكر</label>
                <select
                  value={sugar}
                  onChange={(e) => setSugar(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                >
                  {SUGAR_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Extra Shot */}
            <label className="flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
              <span className="text-xs font-bold text-slate-200">إضافة شوت إسبريسو إضافي (+4 ريال)</span>
              <input
                type="checkbox"
                checked={extraShot}
                onChange={(e) => setExtraShot(e.target.checked)}
                className="w-4 h-4 accent-amber-500"
              />
            </label>

            <button
              type="button"
              onClick={addToCart}
              className="w-full py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm cursor-pointer transition-all"
            >
              إضافة للسلة — {computedUnitPrice} ريال
            </button>
          </div>
        </div>
      )}

      <Footer />
    </div>
  );
}

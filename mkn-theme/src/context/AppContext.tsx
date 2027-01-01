"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Order, Message, Profile } from "@/types/database";
import { profileFromAuthUser } from "@/lib/auth/visitor-oauth";
import {
  LOCALE_CHANGED_EVENT,
  hasExplicitClientLocaleChoice,
  useLanguage,
} from "@/context/LanguageContext";
import { normalizeLocale } from "@/lib/i18n/config";
import {
  groupMessages,
  mapMessageRow,
  mapOrderRow,
  mapOwnedTenant,
  messagesStorageKey,
  ordersStorageKey,
  purgeLegacyMerchantStorage,
  readJsonStorage,
  writeJsonStorage,
  type OwnedTenantLink,
} from "@/lib/merchant/portal-data";

interface AppContextType {
  user: Profile | null;
  authReady: boolean;
  portalLoading: boolean;
  setUser: (user: Profile | null) => void;
  orders: Order[];
  ownedTenants: OwnedTenantLink[];
  addOrder: (storeName: string, mapsUrl: string, notes?: string) => Promise<Order>;
  getOrderById: (id: string) => Order | undefined;
  messages: Record<string, Message[]>;
  addMessage: (orderId: string, content: string) => Promise<Message>;
  addContactMessage: (name: string, email: string, message: string) => Promise<void>;
  logout: () => void;
  toast: { message: string; type: "success" | "error" | "info" } | null;
  showToast: (message: string, type?: "success" | "error" | "info") => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

async function browserSupabase() {
  const { supabase } = await import("@/lib/supabase/client");
  return supabase;
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const router = useRouter();
  const { setLocale } = useLanguage();
  const [user, setUser] = useState<Profile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [messages, setMessages] = useState<Record<string, Message[]>>({});
  const [ownedTenants, setOwnedTenants] = useState<OwnedTenantLink[]>([]);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);
  const userId = user?.id || "";
  const viewerName = user?.full_name || "";
  const [portalUserId, setPortalUserId] = useState("");
  if (portalUserId !== userId) {
    setPortalUserId(userId);
    setPortalLoading(Boolean(userId));
    if (!userId) {
      setOrders([]);
      setMessages({});
      setOwnedTenants([]);
    }
  }

  useEffect(() => {
    purgeLegacyMerchantStorage();
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    void browserSupabase()
      .then((supabase) => {
        if (cancelled) return;
        const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
          if (cancelled) return;
          setUser(session?.user ? profileFromAuthUser(session.user) : null);
          setAuthReady(true);
        });
        unsubscribe = () => sub.subscription.unsubscribe();
        return supabase.auth.getSession();
      })
      .then((result) => {
        if (cancelled || !result) return;
        const sessionUser = result.data.session?.user;
        setUser(sessionUser ? profileFromAuthUser(sessionUser) : null);
        const metaLoc = normalizeLocale(sessionUser?.user_metadata?.preferred_locale);
        if (metaLoc && typeof window !== "undefined" && !hasExplicitClientLocaleChoice()) {
          setLocale(metaLoc, { skipAccountSync: true });
        }
        setAuthReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setUser(null);
          setAuthReady(true);
        }
      });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!userId || typeof window === "undefined") return;
    const onLocaleChanged = (event: Event) => {
      const nextLoc = normalizeLocale(
        (event as CustomEvent<{ locale?: unknown }>).detail?.locale
      );
      if (!nextLoc) return;
      void browserSupabase()
        .then(async (supabase) => {
          await supabase.auth.updateUser({ data: { preferred_locale: nextLoc } }).catch(() => {});
          await supabase
            .from("profiles")
            .update({ preferred_locale: nextLoc })
            .eq("id", userId)
            .then(() => {}, () => {});
        })
        .catch(() => {});
    };
    window.addEventListener(LOCALE_CHANGED_EVENT, onLocaleChanged);
    return () => {
      window.removeEventListener(LOCALE_CHANGED_EVENT, onLocaleChanged);
    };
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      return;
    }

    let cancelled = false;

    void (async () => {
      try {
        const supabase = await browserSupabase();
        const { data: orderRows, error: orderError } = await supabase
          .from("orders")
          .select("id,user_id,store_name,maps_url,notes,status,created_at")
          .eq("user_id", userId)
          .order("created_at", { ascending: false });
        if (orderError) throw orderError;

        const nextOrders = (orderRows || [])
          .map((row) => mapOrderRow(row as Record<string, unknown>))
          .filter((row): row is Order => Boolean(row))
          .filter((row) => row.user_id === userId);

        const ids = nextOrders.map((order) => order.id);
        let nextMessages: Record<string, Message[]> = {};
        if (ids.length > 0) {
          const { data: messageRows, error: messageError } = await supabase
            .from("messages")
            .select("id,order_id,sender_id,content,created_at")
            .in("order_id", ids)
            .order("created_at", { ascending: true });
          if (messageError) throw messageError;
          const mapped = (messageRows || [])
            .map((row) => mapMessageRow(row as Record<string, unknown>, userId, viewerName))
            .filter((row): row is Message => Boolean(row));
          nextMessages = groupMessages(mapped);
        }

        let nextTenants: OwnedTenantLink[] = [];
        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData.session?.access_token;
        if (accessToken) {
          const tenantsRes = await fetch("/api/merchant/tenants", {
            headers: { Authorization: `Bearer ${accessToken}` },
            cache: "no-store",
          });
          if (tenantsRes.ok) {
            const payload = (await tenantsRes.json()) as { tenants?: unknown[] };
            if (Array.isArray(payload.tenants)) {
              const seen = new Set<string>();
              nextTenants = payload.tenants
                .map((row) => mapOwnedTenant(row as Record<string, unknown>))
                .filter((row): row is OwnedTenantLink => {
                  if (!row || seen.has(row.slug)) return false;
                  seen.add(row.slug);
                  return true;
                });
            }
          }
        }

        if (cancelled) return;
        setOrders(nextOrders);
        setMessages(nextMessages);
        setOwnedTenants(nextTenants);
        writeJsonStorage(ordersStorageKey(userId), nextOrders);
        writeJsonStorage(messagesStorageKey(userId), nextMessages);
      } catch {
        if (cancelled) return;
        const cachedOrders = readJsonStorage<unknown[]>(ordersStorageKey(userId), [])
          .map((row) => mapOrderRow(row as Record<string, unknown>))
          .filter((row): row is Order => Boolean(row))
          .filter((row) => row.user_id === userId);
        const cachedMessages = readJsonStorage<Record<string, Message[]>>(messagesStorageKey(userId), {});
        setOrders(cachedOrders);
        setMessages(cachedMessages && typeof cachedMessages === "object" ? cachedMessages : {});
        setOwnedTenants([]);
      } finally {
        if (!cancelled) setPortalLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [userId, viewerName]);

  const showToast = (message: string, type: "success" | "error" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  const logout = () => {
    setUser(null);
    setOrders([]);
    setMessages({});
    setOwnedTenants([]);
    purgeLegacyMerchantStorage();
    void browserSupabase()
      .then((supabase) => supabase.auth.signOut())
      .catch(() => undefined);
    showToast("تم تسجيل الخروج بنجاح.", "info");
    router.replace("/login");
  };

  const addOrder = async (storeName: string, mapsUrl: string, notes?: string): Promise<Order> => {
    const current = user;
    if (!current) {
      const message = "يرجى تسجيل الدخول قبل إرسال الطلب.";
      showToast(message, "error");
      throw new Error(message);
    }

    try {
      const supabase = await browserSupabase();
      const { data, error } = await supabase
        .from("orders")
        .insert({
          user_id: current.id,
          store_name: storeName,
          maps_url: mapsUrl,
          notes: notes || null,
          status: "pending",
        })
        .select("id,user_id,store_name,maps_url,notes,status,created_at")
        .single();
      if (error || !data) throw error || new Error("insert-failed");
      const created = mapOrderRow({ ...(data as Record<string, unknown>), user_name: current.full_name });
      if (!created) throw new Error("insert-invalid");
      setOrders((prev) => {
        const next = [created, ...prev.filter((order) => order.id !== created.id)];
        writeJsonStorage(ordersStorageKey(current.id), next);
        return next;
      });
      showToast("تم إرسال طلبك بنجاح! سيتم مراجعته من قبل فريق التحسين.", "success");
      return created;
    } catch {
      const message = "تعذّر حفظ الطلب. تأكد من تسجيل الدخول ثم أعد المحاولة.";
      showToast(message, "error");
      throw new Error(message);
    }
  };

  const getOrderById = (id: string) => orders.find((order) => order.id === id);

  const addMessage = async (orderId: string, content: string): Promise<Message> => {
    const current = user;
    if (!current) {
      const message = "يرجى تسجيل الدخول قبل إرسال الرسالة.";
      showToast(message, "error");
      throw new Error(message);
    }
    const order = orders.find((item) => item.id === orderId && item.user_id === current.id);
    if (!order) {
      const message = "لا يمكن إرسال رسالة على طلب لا يخص حسابك.";
      showToast(message, "error");
      throw new Error(message);
    }

    try {
      const supabase = await browserSupabase();
      const { data, error } = await supabase
        .from("messages")
        .insert({
          order_id: orderId,
          sender_id: current.id,
          content,
        })
        .select("id,order_id,sender_id,content,created_at")
        .single();
      if (error || !data) throw error || new Error("insert-failed");
      const created = mapMessageRow(data as Record<string, unknown>, current.id, current.full_name);
      if (!created) throw new Error("insert-invalid");
      setMessages((prev) => {
        const next = {
          ...prev,
          [orderId]: [...(prev[orderId] || []), created],
        };
        writeJsonStorage(messagesStorageKey(current.id), next);
        return next;
      });
      return created;
    } catch {
      const message = "تعذّر إرسال الرسالة. حاول مرة أخرى.";
      showToast(message, "error");
      throw new Error(message);
    }
  };

  const addContactMessage = async (name: string, email: string, message: string) => {
    let res: Response;
    try {
      res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, message }),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      const failure = "تعذّر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.";
      showToast(failure, "error");
      throw new Error(failure);
    }
    const data = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string };
    if (!res.ok || !data.success) {
      const failure = data.message || "تعذّر إرسال الرسالة. حاول مرة أخرى.";
      showToast(failure, "error");
      throw new Error(failure);
    }
    showToast(data.message || "تم استلام رسالتك وسنرد عليك قريباً.", "success");
  };

  return (
    <AppContext.Provider
      value={{
        user,
        authReady,
        portalLoading,
        setUser,
        orders,
        ownedTenants,
        addOrder,
        getOrderById,
        messages,
        addMessage,
        addContactMessage,
        logout,
        toast,
        showToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error("useApp must be used within an AppProvider");
  return context;
};

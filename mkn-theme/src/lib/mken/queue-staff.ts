/**
 * Client-side and shared helpers for managing queue staff from `/admin/queue/staff`.
 * Counters are bound by user ID (`counter_id` / `current_user_id`), never by free-text `operator_name`.
 */

export type QueueStaffRole = "counter_agent" | "receptionist";
export type QueueUserRole = QueueStaffRole | "admin";

export interface QueueStaffUser {
  id: string;
  full_name: string;
  role: QueueUserRole;
  phone: string;
  email?: string;
  username?: string;
  counter_id: string | null;
  counter_name?: string | null;
  is_active: boolean;
  has_pin: boolean;
  session_epoch: number;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface QueueCounterSummary {
  id: string;
  name: string;
  counter_number: number;
  status: string;
  current_user_id: string | null;
  current_user_name?: string | null;
}

export interface UpsertQueueUserInput {
  id?: string;
  full_name: string;
  phone?: string;
  role: QueueUserRole;
  counter_id?: string | null;
  is_active?: boolean;
}

export interface QueueApiResponse {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  message?: string;
}

export interface ListQueueUsersResponse extends QueueApiResponse {
  users: QueueStaffUser[];
  counters: QueueCounterSummary[];
}

export interface UpsertQueueUserResponse extends QueueApiResponse {
  user?: QueueStaffUser;
  temporaryPin?: string;
}

export interface SetQueueUserPinResponse extends QueueApiResponse {
  user?: QueueStaffUser;
  temporaryPin?: string;
}

export interface DisableQueueUserResponse extends QueueApiResponse {
  user?: QueueStaffUser;
}

export const QUEUE_STAFF_ROLES: readonly QueueStaffRole[] = [
  "counter_agent",
  "receptionist",
] as const;

export const QUEUE_ROLE_LABELS: Record<string, string> = {
  counter_agent: "موظف كاونتر",
  receptionist: "استقبال",
  admin: "مدير",
};

export interface AdminSessionLike {
  role?: string | null;
  access?: string;
  queueRole?: string | null;
}

/**
 * Only full tenant/platform admins may open `/admin/queue/staff`.
 * Counter agents, receptionists, and sales-only sessions are blocked.
 */
export function canAccessQueueStaffAdmin(session: AdminSessionLike | null | undefined): boolean {
  if (!session) return false;
  if (session.access === "sales") return false;
  if (session.queueRole === "counter_agent" || session.queueRole === "receptionist") return false;
  return session.role === "super" || session.role === "client";
}

export function normalizeQueueStaffPhone(raw: string): string | null {
  const text = String(raw || "").trim();
  if (!text) return "";
  let value = text.replace(/[\s\-().]/g, "");
  if (value.startsWith("00")) value = "+" + value.slice(2);
  let digits = value.startsWith("+")
    ? value.slice(1).replace(/\D/g, "")
    : value.replace(/\D/g, "");
  if (digits.startsWith("966")) digits = digits.slice(3);
  else if (digits.startsWith("0")) digits = digits.slice(1);
  if (!/^5\d{8}$/.test(digits)) return null;
  return "+966" + digits;
}

export function validateQueueStaffDraft(input: {
  full_name: string;
  phone?: string;
  role: string;
  counter_id?: string | null;
  allowAdminRole?: boolean;
}): { ok: true; data: UpsertQueueUserInput } | { ok: false; error: string } {
  const fullName = String(input.full_name || "").trim();
  if (!fullName) {
    return { ok: false, error: "يرجى إدخال اسم الموظف." };
  }
  const roleAllowed =
    input.role === "counter_agent" ||
    input.role === "receptionist" ||
    (Boolean(input.allowAdminRole) && input.role === "admin");
  if (!roleAllowed) {
    return { ok: false, error: "اختر دوراً صحيحاً: موظف كاونتر أو استقبال." };
  }
  const phone = normalizeQueueStaffPhone(input.phone || "");
  if (phone === null) {
    return { ok: false, error: "رقم الجوال يجب أن يكون جوالاً سعودياً بصيغة +9665xxxxxxxx." };
  }
  const counterId = input.counter_id ? String(input.counter_id).trim() : null;
  return {
    ok: true,
    data: {
      full_name: fullName,
      phone: phone || "",
      role: input.role as QueueUserRole,
      counter_id: counterId || null,
    },
  };
}

/**
 * Resolves the counter linked to a user by user ID (`counter_id` / `current_user_id`),
 * never by free-text `operator_name`.
 */
export function counterForQueueUser(
  user: Pick<QueueStaffUser, "id" | "counter_id">,
  counters: QueueCounterSummary[]
): QueueCounterSummary | null {
  if (user.counter_id) {
    const direct = counters.find((c) => c.id === user.counter_id);
    if (direct) return direct;
  }
  return counters.find((c) => c.current_user_id === user.id) || null;
}

export function counterLabelForUser(
  user: Pick<QueueStaffUser, "id" | "counter_id" | "counter_name">,
  counters: QueueCounterSummary[]
): string {
  const linked = counterForQueueUser(user, counters);
  if (linked) return linked.name || `كاونتر ${linked.counter_number}`;
  if (user.counter_name) return user.counter_name;
  return "غير مرتبط بكاونتر";
}

type FetchLike = typeof fetch;

async function postQueueAction<T extends Record<string, unknown>>(
  action: string,
  body: Record<string, unknown>,
  fetchImpl: FetchLike = fetch
): Promise<{ status: number; ok: boolean; data: T }> {
  const res = await fetchImpl(`/api/v1/queue?action=${encodeURIComponent(action)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, ok: res.ok && data?.ok !== false, data };
}

export async function listQueueUsers(fetchImpl: FetchLike = fetch): Promise<ListQueueUsersResponse> {
  const { status, ok, data } = await postQueueAction<{
    ok?: boolean;
    users?: QueueStaffUser[];
    counters?: QueueCounterSummary[];
    code?: string;
    error?: string;
    message?: string;
  }>("list-queue-users", {}, fetchImpl);

  return {
    ok,
    status,
    code: data.code,
    error: data.error,
    message: data.message,
    users: Array.isArray(data.users) ? data.users : [],
    counters: Array.isArray(data.counters) ? data.counters : [],
  };
}

export async function upsertQueueUser(
  input: UpsertQueueUserInput,
  fetchImpl: FetchLike = fetch
): Promise<UpsertQueueUserResponse> {
  const payload: Record<string, unknown> = {
    full_name: input.full_name,
    phone: input.phone ?? "",
    role: input.role,
    counter_id: input.counter_id ?? null,
  };
  if (input.id) payload.id = input.id;
  if (typeof input.is_active === "boolean") payload.is_active = input.is_active;

  const { status, ok, data } = await postQueueAction<{
    ok?: boolean;
    user?: QueueStaffUser;
    temporaryPin?: string;
    code?: string;
    error?: string;
    message?: string;
  }>("upsert-queue-user", payload, fetchImpl);

  return {
    ok,
    status,
    code: data.code,
    error: data.error,
    message: data.message,
    user: data.user,
    temporaryPin: typeof data.temporaryPin === "string" ? data.temporaryPin : undefined,
  };
}

export async function setQueueUserPin(
  userId: string,
  pin?: string,
  fetchImpl: FetchLike = fetch
): Promise<SetQueueUserPinResponse> {
  const payload: Record<string, unknown> = { userId };
  if (pin && pin.trim()) payload.pin = pin.trim();

  const { status, ok, data } = await postQueueAction<{
    ok?: boolean;
    user?: QueueStaffUser;
    temporaryPin?: string;
    code?: string;
    error?: string;
    message?: string;
  }>("set-queue-user-pin", payload, fetchImpl);

  return {
    ok,
    status,
    code: data.code,
    error: data.error,
    message: data.message,
    user: data.user,
    temporaryPin: typeof data.temporaryPin === "string" ? data.temporaryPin : undefined,
  };
}

export async function disableQueueUser(
  userId: string,
  fetchImpl: FetchLike = fetch
): Promise<DisableQueueUserResponse> {
  const { status, ok, data } = await postQueueAction<{
    ok?: boolean;
    user?: QueueStaffUser;
    code?: string;
    error?: string;
    message?: string;
  }>("disable-queue-user", { userId }, fetchImpl);

  return {
    ok,
    status,
    code: data.code,
    error: data.error,
    message: data.message,
    user: data.user,
  };
}

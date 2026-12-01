export const GRACE_PERIOD_DAYS = 7;
export const PRE_EXPIRY_REMINDER_DAYS = [7, 3, 1] as const;
export const FAILURE_REMINDER_DAYS = [1, 3, 5] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const HARD_INACTIVE_STATUSES = new Set([
  "expired",
  "suspended",
  "cancelled",
  "canceled",
  "disabled",
  "inactive",
]);

export type SubscriptionPhase = "active" | "pre_expiry" | "grace" | "expired";

export type SubscriptionNotice = {
  status: string;
  phase: SubscriptionPhase;
  subscriptionEnd: string | null;
  daysLeft: number | null;
  graceDaysLeft: number | null;
  graceEndsAt: string | null;
};

/**
 * Evaluate a tenant's subscription phase (`active`, `pre_expiry` <=7d, `grace` 1..7d past end, or `expired`).
 */
export function evaluateSubscriptionState(
  statusRaw: string | null | undefined,
  subscriptionEndIso: string | null | undefined,
  now = new Date()
): SubscriptionNotice {
  const status = (statusRaw || "active").trim().toLowerCase() || "active";
  const endStr = (subscriptionEndIso || "").trim() || null;

  if (HARD_INACTIVE_STATUSES.has(status)) {
    return {
      status,
      phase: "expired",
      subscriptionEnd: endStr,
      daysLeft: 0,
      graceDaysLeft: 0,
      graceEndsAt: null,
    };
  }

  if (!endStr) {
    return {
      status,
      phase: "active",
      subscriptionEnd: null,
      daysLeft: null,
      graceDaysLeft: null,
      graceEndsAt: null,
    };
  }

  const endDate = new Date(endStr);
  if (Number.isNaN(endDate.getTime())) {
    return {
      status,
      phase: "active",
      subscriptionEnd: endStr,
      daysLeft: null,
      graceDaysLeft: null,
      graceEndsAt: null,
    };
  }

  const endMs = endDate.getTime();
  const nowMs = now.getTime();
  const timeDiff = endMs - nowMs;

  if (timeDiff > 0) {
    const daysLeft = Math.ceil(timeDiff / DAY_MS);
    return {
      status,
      phase: daysLeft <= GRACE_PERIOD_DAYS ? "pre_expiry" : "active",
      subscriptionEnd: endStr,
      daysLeft,
      graceDaysLeft: null,
      graceEndsAt: null,
    };
  }

  const elapsedMs = nowMs - endMs;
  const graceEndMs = endMs + GRACE_PERIOD_DAYS * DAY_MS;
  const graceEndsAt = new Date(graceEndMs).toISOString();

  if (elapsedMs >= GRACE_PERIOD_DAYS * DAY_MS) {
    return {
      status,
      phase: "expired",
      subscriptionEnd: endStr,
      daysLeft: 0,
      graceDaysLeft: 0,
      graceEndsAt,
    };
  }

  const graceDaysLeft = Math.max(1, Math.min(GRACE_PERIOD_DAYS, Math.ceil((graceEndMs - nowMs) / DAY_MS)));
  return {
    status,
    phase: "grace",
    subscriptionEnd: endStr,
    daysLeft: 0,
    graceDaysLeft,
    graceEndsAt,
  };
}

/** True when a tenant is active, in trial, or still inside its 7-day grace period. */
export function isSubscriptionWithinGrace(
  statusRaw: string | null | undefined,
  subscriptionEndIso: string | null | undefined,
  now = new Date()
): boolean {
  const state = evaluateSubscriptionState(statusRaw, subscriptionEndIso, now);
  return state.phase !== "expired";
}

export function pickPreExpiryBucket(daysLeft: number): 7 | 3 | 1 | null {
  if (daysLeft <= 0) return null;
  if (daysLeft <= 1) return 1;
  if (daysLeft <= 3) return 3;
  if (daysLeft <= 7) return 7;
  return null;
}

export function pickFailureBucket(graceDay: number): 1 | 3 | 5 | null {
  if (graceDay < 1 || graceDay > GRACE_PERIOD_DAYS) return null;
  if (graceDay >= 5) return 5;
  if (graceDay >= 3) return 3;
  return 1;
}

/** Remove prior billing-cycle reminder markers when a payment extends the subscription. */
export function stripLifecycleReminderTags(reminders: unknown): string[] {
  if (!Array.isArray(reminders)) return [];
  return reminders
    .map((item) => String(item))
    .filter(
      (tag) =>
        tag !== "14" &&
        tag !== "30" &&
        tag !== "expired" &&
        !/^(pre|fail|trial|grace)_\d+$/.test(tag)
    );
}

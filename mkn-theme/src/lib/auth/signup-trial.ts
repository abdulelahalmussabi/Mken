export type MerchantSignupResult =
  | { ok: false; message: string }
  | { ok: true; needsConfirmation: true; message: string }
  | { ok: true; needsConfirmation: false };

export type SignupContinuation =
  | { kind: "error"; message: string }
  | { kind: "confirm"; message: string }
  | { kind: "redirect"; url: string }
  | { kind: "dashboard" };

type TrialResponse = {
  success?: boolean;
  redirect?: string;
  message?: string;
} | null;

type TrialFetch = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    credentials?: RequestCredentials;
    body?: string;
  }
) => Promise<{
  ok: boolean;
  json: () => Promise<TrialResponse>;
}>;

/**
 * After email signup: confirmation-only accounts keep their message.
 * An active session with a chosen activity starts the trial and follows its redirect.
 * Missing activity (OAuth or email without a selection) returns to the dashboard.
 * A failed trial call does not fail the account that was just created.
 */
export async function continueAfterMerchantSignup(input: {
  result: MerchantSignupResult;
  activityId?: string | null;
  planId?: string | null;
  fetchImpl?: TrialFetch;
  getAccessToken?: () => Promise<string>;
}): Promise<SignupContinuation> {
  const { result } = input;
  if (!result.ok) return { kind: "error", message: result.message };
  if (result.needsConfirmation) return { kind: "confirm", message: result.message };

  const activityId = (input.activityId || "").trim();
  if (!activityId) return { kind: "dashboard" };
  const planId = (input.planId || "").trim().toLowerCase();

  const fetchImpl = (input.fetchImpl || fetch) as TrialFetch;
  try {
    let token = "";
    if (input.getAccessToken) {
      try {
        token = (await input.getAccessToken()) || "";
      } catch {
        token = "";
      }
    }
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetchImpl("/api/merchant/start-trial", {
      method: "POST",
      headers,
      credentials: "same-origin",
      body: JSON.stringify({ activityId, ...(planId ? { planId } : {}) }),
    });
    const data = await response.json().catch(() => null);
    const redirect = data && typeof data.redirect === "string" ? data.redirect : "";
    if (response.ok && data?.success && redirect) {
      return { kind: "redirect", url: redirect };
    }
  } catch {
    // The account exists. The dashboard trial card can start it again.
  }
  return { kind: "dashboard" };
}

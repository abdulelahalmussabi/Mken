export type StartTrialClientResult =
  | { ok: true; redirect: string; message?: string; slug?: string }
  | { ok: false; message: string };

export async function startTrialRequest(opts: {
  activityId: string;
  accessToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<StartTrialClientResult> {
  const activityId = (opts.activityId || "").trim();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.accessToken) {
    headers.Authorization = `Bearer ${opts.accessToken}`;
  }
  const doFetch = opts.fetchImpl || fetch;
  try {
    const res = await doFetch("/api/merchant/start-trial", {
      method: "POST",
      headers,
      body: JSON.stringify({ activityId }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      redirect?: string;
      message?: string;
      slug?: string;
    };
    if (!res.ok || !data.success) {
      return {
        ok: false,
        message: data.message || "تعذّر تفعيل التجربة المجانية",
      };
    }
    const redirect =
      typeof data.redirect === "string" && data.redirect.trim()
        ? data.redirect.trim()
        : "/admin/sales";
    return {
      ok: true,
      redirect,
      message: typeof data.message === "string" ? data.message : undefined,
      slug: typeof data.slug === "string" ? data.slug : undefined,
    };
  } catch {
    return { ok: false, message: "تعذّر الاتصال بالخادم" };
  }
}

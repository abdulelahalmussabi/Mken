import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  CONTACT_INBOX,
  contactEmailBodies,
  deliverContactMessage,
  type ContactPayload,
} from "@/lib/mken/contact-message";
import { publicSupabaseEnv } from "@/lib/supabase/public-env";
import { getRequestLocale } from "@/lib/i18n/server";
import type { Locale } from "@/lib/i18n";

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 5;
const buckets = new Map<string, { windowStart: number; count: number }>();

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip") || "unknown";
}

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const bucket = buckets.get(ip);
  if (!bucket || now - bucket.windowStart > WINDOW_MS) {
    buckets.set(ip, { windowStart: now, count: 1 });
    return false;
  }
  bucket.count += 1;
  return bucket.count > MAX_ATTEMPTS;
}

async function insertContact(row: ContactPayload): Promise<{ error?: string | null }> {
  const env = publicSupabaseEnv();
  if (!env || env.url.includes("mock-project-id")) {
    return { error: "supabase-unconfigured" };
  }
  const db = createClient(env.url, env.anon, { auth: { persistSession: false } });
  const { error } = await db.from("contact_messages").insert({
    name: row.name,
    email: row.email,
    message: row.message,
  });
  return { error: error ? error.message : null };
}

async function emailContact(row: ContactPayload, locale: Locale = "ar"): Promise<{ sent: boolean; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return { sent: false, error: "RESEND_API_KEY not configured" };
  const from = process.env.MKEN_EMAIL_FROM?.trim() || "منصة مكّن <noreply@mken.live>";
  const bodies = contactEmailBodies(row, locale);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [CONTACT_INBOX],
        reply_to: row.email,
        subject: bodies.subject,
        text: bodies.text,
        html: bodies.html,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { sent: false, error: `resend-${res.status}` };
    return { sent: true };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : "resend-failed" };
  }
}

export async function POST(request: Request) {
  const reqLocale = getRequestLocale(request);
  if (rateLimited(clientIp(request))) {
    return NextResponse.json(
      {
        success: false,
        message:
          reqLocale === "en"
            ? "Too many messages sent. Please wait a minute and try again."
            : "تم إرسال عدة رسائل. انتظر دقيقة ثم حاول مرة أخرى.",
      },
      { status: 429 }
    );
  }

  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }

  const result = await deliverContactMessage(
    body,
    {
      insert: insertContact,
      sendEmail: process.env.RESEND_API_KEY?.trim() ? (row) => emailContact(row, reqLocale) : undefined,
    },
    reqLocale
  );

  if (!result.ok) {
    return NextResponse.json({ success: false, message: result.message }, { status: 400 });
  }
  return NextResponse.json({
    success: true,
    message: result.message,
    stored: result.stored,
    emailed: result.emailed,
  });
}

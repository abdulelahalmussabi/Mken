import { localeDir, type Locale } from "@/lib/i18n/config";

export const CONTACT_INBOX = "info@mken.live";

export type ContactPayload = { name: string; email: string; message: string };

export type ContactDelivery = {
  ok: boolean;
  message: string;
  stored: boolean;
  emailed: boolean;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseContactPayload(
  input: unknown,
  locale: Locale = "ar"
): { ok: true; value: ContactPayload } | { ok: false; message: string } {
  const body = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const name = String(body.name || "").trim().replace(/\s+/g, " ");
  const email = String(body.email || "").trim().toLowerCase();
  const message = String(body.message || "").trim();

  if (name.length < 3 || name.length > 120) {
    return {
      ok: false,
      message:
        locale === "en"
          ? "Name must be at least 3 characters."
          : "الاسم يجب أن يتكون من 3 حروف على الأقل.",
    };
  }
  if (!EMAIL_PATTERN.test(email) || email.length > 200) {
    return {
      ok: false,
      message:
        locale === "en"
          ? "Please enter a valid email address."
          : "يرجى إدخال بريد إلكتروني صحيح.",
    };
  }
  if (message.length < 10 || message.length > 4000) {
    return {
      ok: false,
      message:
        locale === "en"
          ? "Message must be at least 10 characters."
          : "الرسالة يجب أن تتكون من 10 حروف على الأقل.",
    };
  }
  return { ok: true, value: { name, email, message } };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function contactEmailBodies(
  payload: ContactPayload,
  locale: Locale = "ar"
): { subject: string; text: string; html: string } {
  const dir = localeDir(locale);
  const nameLabel = locale === "en" ? "Name" : "الاسم";
  const emailLabel = locale === "en" ? "Email" : "البريد";
  const subject =
    locale === "en"
      ? `New contact message from ${payload.name}`
      : `رسالة تواصل جديدة من ${payload.name}`;
  const text = `${nameLabel}: ${payload.name}\n${emailLabel}: ${payload.email}\n\n${payload.message}`;
  const html = `<div dir="${dir}" style="font-family:Tahoma,Arial,sans-serif;line-height:1.8">
    <p><strong>${nameLabel}:</strong> ${escapeHtml(payload.name)}</p>
    <p><strong>${emailLabel}:</strong> ${escapeHtml(payload.email)}</p>
    <p style="white-space:pre-wrap">${escapeHtml(payload.message)}</p>
  </div>`;
  return { subject, text, html };
}

export async function deliverContactMessage(
  input: unknown,
  deps: {
    insert: (row: ContactPayload) => Promise<{ error?: string | null }>;
    sendEmail?: (payload: ContactPayload) => Promise<{ sent: boolean; error?: string }>;
  },
  locale: Locale = "ar"
): Promise<ContactDelivery> {
  const parsed = parseContactPayload(input, locale);
  if (!parsed.ok) return { ok: false, message: parsed.message, stored: false, emailed: false };

  let stored = false;
  let emailed = false;
  try {
    const inserted = await deps.insert(parsed.value);
    stored = !inserted.error;
  } catch {
    stored = false;
  }

  if (deps.sendEmail) {
    try {
      const sent = await deps.sendEmail(parsed.value);
      emailed = Boolean(sent.sent);
    } catch {
      emailed = false;
    }
  }

  if (stored || emailed) {
    return {
      ok: true,
      message:
        locale === "en"
          ? "Your message has been received. We will reply shortly."
          : "تم استلام رسالتك وسنرد عليك قريباً.",
      stored,
      emailed,
    };
  }

  return {
    ok: false,
    message:
      locale === "en"
        ? "Could not send message. Please try again shortly."
        : "تعذّر إرسال الرسالة. حاول مرة أخرى بعد قليل.",
    stored: false,
    emailed: false,
  };
}

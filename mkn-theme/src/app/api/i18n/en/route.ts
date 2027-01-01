import {
  EN_DICTIONARY_SCRIPT_BODY,
  EN_DICTIONARY_VERSION,
} from "@/lib/i18n/en-asset";

export const dynamic = "force-static";

export function GET() {
  return new Response(EN_DICTIONARY_SCRIPT_BODY, {
    status: 200,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=31536000, immutable",
      ETag: `"${EN_DICTIONARY_VERSION}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

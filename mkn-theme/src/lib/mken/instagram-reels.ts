export const GRAPH_API_BASE = "https://graph.facebook.com/v18.0";
export const IG_MEDIA_BUCKET = "mken-ig-media";

export const REEL_MAX_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB
export const REEL_MIN_DURATION_SECONDS = 3;
export const REEL_MAX_DURATION_SECONDS = 90;
export const REEL_POLL_INTERVAL_MS = 5_000;
export const REEL_POLL_MAX_WAIT_MS = 60_000;
export const REEL_SIGNED_URL_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

export type GraphFetchResponse = {
  ok: boolean;
  status?: number;
  headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
  arrayBuffer?: () => Promise<ArrayBuffer>;
};

export type GraphFetchFn = (input: string, init?: RequestInit) => Promise<GraphFetchResponse>;

export type ReelPublishDeps = {
  graphBase?: string;
  fetchFn?: GraphFetchFn;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  pollIntervalMs?: number;
  maxWaitMs?: number;
};

export type ReelPublishInput = {
  igUserId: string;
  pageId?: string;
  alsoFacebook: boolean;
  videoUrl: string;
  coverUrl?: string;
  caption: string;
  shareToFeed: boolean;
  existingContainerId?: string;
  token: string;
  onContainerCreated?: (containerId: string) => Promise<void>;
};

export type ReelPublishResult =
  | {
      status: "PUBLISHED";
      containerId: string;
      igMediaId: string;
      fbPostId: string;
      warning?: string;
    }
  | {
      status: "PROCESSING";
      containerId: string;
    }
  | {
      status: "FAILED";
      containerId?: string;
      error: string;
    };

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function formatReelGraphError(body: Record<string, unknown>, fallback: string): string {
  const err = body.error;
  if (err && typeof err === "object") {
    const typed = err as { message?: string; code?: number; error_subcode?: number };
    if (typed.code === 10 || typed.code === 200 || typed.error_subcode === 33) {
      return `${fallback}: أضف صلاحيات instagram_content_publish و instagram_basic و pages_manage_posts إلى توكن المستخدم النظامي، اربط الصفحة بحساب إنستقرام المهني، ثم أعد توليد التوكن وانشر من Vercel.`;
    }
    if (typed.message) return `${fallback}: ${typed.message}`;
  }
  return fallback;
}

export function validateReelMetadata(input: {
  fileSize?: number;
  mimeType?: string;
  durationSeconds?: number;
}): { ok: true } | { ok: false; error: string } {
  const mime = (input.mimeType || "").trim().toLowerCase().split(";")[0];
  if (mime !== "video/mp4") {
    return { ok: false, error: "يجب أن يكون الفيديو بصيغة MP4 فقط." };
  }
  const size = Number(input.fileSize);
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, error: "ملف الفيديو فارغ أو غير صالح." };
  }
  if (size > REEL_MAX_SIZE_BYTES) {
    return { ok: false, error: "حجم الفيديو يجب أن لا يتجاوز 100 ميجا." };
  }
  if (input.durationSeconds !== undefined) {
    const duration = Number(input.durationSeconds);
    if (
      !Number.isFinite(duration) ||
      duration < REEL_MIN_DURATION_SECONDS ||
      duration > REEL_MAX_DURATION_SECONDS
    ) {
      return { ok: false, error: "مدة الريل يجب أن تكون بين 3 ثوانٍ و90 ثانية." };
    }
  }
  return { ok: true };
}

export function buildTenantReelPath(tenantSlug: string, suffix?: string): string {
  const cleanSlug = tenantSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  const rand = suffix || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${cleanSlug}/reels/${rand}.mp4`;
}

export function isTenantStoragePath(
  tenantSlug: string,
  objectPath: string,
  subFolder?: "reels"
): boolean {
  const cleanSlug = tenantSlug.trim().toLowerCase();
  if (!cleanSlug || !objectPath) return false;
  if (
    objectPath.startsWith("/") ||
    objectPath.includes("\\") ||
    objectPath.includes("..") ||
    /[\r\n\0]/.test(objectPath)
  ) {
    return false;
  }
  let decoded = objectPath;
  try {
    decoded = decodeURIComponent(objectPath);
  } catch {
    return false;
  }
  if (decoded.includes("..") || decoded.includes("\\") || decoded.startsWith("/")) {
    return false;
  }
  const expectedPrefix = subFolder ? `${cleanSlug}/${subFolder}/` : `${cleanSlug}/`;
  return decoded.startsWith(expectedPrefix) && decoded.length > expectedPrefix.length;
}

export function extractStorageBucketPath(url: string, bucketName = IG_MEDIA_BUCKET): string | null {
  try {
    const parsed = new URL(url);
    const markers = [
      `/storage/v1/object/public/${bucketName}/`,
      `/storage/v1/object/sign/${bucketName}/`,
      `/storage/v1/object/authenticated/${bucketName}/`,
      `/storage/v1/object/${bucketName}/`,
    ];
    for (const marker of markers) {
      const idx = parsed.pathname.indexOf(marker);
      if (idx !== -1) {
        return parsed.pathname.slice(idx + marker.length);
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function isUrlAllowedForTenant(
  url: string,
  tenantSlug: string,
  bucketName = IG_MEDIA_BUCKET
): boolean {
  const trimmed = url.trim();
  if (!/^https:\/\//i.test(trimmed)) return false;
  const bucketPath = extractStorageBucketPath(trimmed, bucketName);
  if (bucketPath === null) return true;
  return isTenantStoragePath(tenantSlug, bucketPath);
}

// --- Pure MP4 binary inspection (ftyp + moov/mvhd duration) ---

function readAscii4(buf: Uint8Array, offset: number): string {
  return String.fromCharCode(buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3]);
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3]) >>>
    0
  );
}

function readUint64BE(buf: Uint8Array, offset: number): number {
  const high = readUint32BE(buf, offset);
  const low = readUint32BE(buf, offset + 4);
  return high * 2 ** 32 + low;
}

export function hasMp4FtypHeader(buf: Uint8Array): boolean {
  if (buf.length < 12) return false;
  return readAscii4(buf, 4) === "ftyp";
}

function parseBoxHeader(
  buf: Uint8Array,
  offset: number,
  remainingTotal: number
): { type: string; size: number; headerSize: number } | null {
  if (offset + 8 > buf.length) return null;
  const rawSize = readUint32BE(buf, offset);
  const type = readAscii4(buf, offset + 4);
  if (rawSize === 1) {
    if (offset + 16 > buf.length) return null;
    const extSize = readUint64BE(buf, offset + 8);
    if (extSize < 16) return null;
    return { type, size: extSize, headerSize: 16 };
  }
  if (rawSize === 0) {
    return { type, size: remainingTotal, headerSize: 8 };
  }
  if (rawSize < 8) return null;
  return { type, size: rawSize, headerSize: 8 };
}

export function parseMvhdDurationFromMoovPayload(payload: Uint8Array): number | null {
  let offset = 0;
  while (offset + 8 <= payload.length) {
    const box = parseBoxHeader(payload, offset, payload.length - offset);
    if (!box) break;
    if (box.type === "mvhd") {
      const start = offset + box.headerSize;
      if (start + 20 > payload.length) return null;
      const version = payload[start];
      if (version === 0) {
        const timescale = readUint32BE(payload, start + 12);
        const duration = readUint32BE(payload, start + 16);
        if (timescale <= 0 || duration <= 0) return null;
        return duration / timescale;
      }
      if (version === 1) {
        if (start + 32 > payload.length) return null;
        const timescale = readUint32BE(payload, start + 20);
        const duration = readUint64BE(payload, start + 24);
        if (timescale <= 0 || duration <= 0) return null;
        return duration / timescale;
      }
      return null;
    }
    offset += box.size;
  }
  return null;
}

export function parseMp4DurationFromBuffer(buf: Uint8Array): number | null {
  if (!hasMp4FtypHeader(buf)) return null;
  let offset = 0;
  while (offset + 8 <= buf.length) {
    const box = parseBoxHeader(buf, offset, buf.length - offset);
    if (!box) break;
    if (box.type === "moov") {
      const end = Math.min(buf.length, offset + box.size);
      const payload = buf.subarray(offset + box.headerSize, end);
      return parseMvhdDurationFromMoovPayload(payload);
    }
    offset += box.size;
  }
  return null;
}

function parseContentRangeTotal(header: string | null): number | null {
  if (!header) return null;
  const match = header.match(/\/(\d+)$/);
  if (!match) return null;
  const total = Number(match[1]);
  return Number.isFinite(total) && total > 0 ? total : null;
}

async function fetchRangeBytes(
  url: string,
  start: number,
  end: number,
  fetchFn: GraphFetchFn
): Promise<{ bytes: Uint8Array; totalSize: number | null } | null> {
  const res = await fetchFn(url, {
    method: "GET",
    headers: { Range: `bytes=${start}-${end}` },
  });
  if (!res.ok || !res.arrayBuffer) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  const totalFromRange = parseContentRangeTotal(res.headers?.get("content-range") || null);
  const contentLength = Number(res.headers?.get("content-length") || "");
  const totalSize =
    totalFromRange ?? (Number.isFinite(contentLength) && contentLength > 0 ? contentLength : bytes.length);
  return { bytes, totalSize };
}

export async function inspectUploadedMp4FromUrl(
  url: string,
  fetchFn: GraphFetchFn = fetch as unknown as GraphFetchFn
): Promise<{ ok: true; sizeBytes: number; durationSeconds: number } | { ok: false; error: string }> {
  const firstWindow = 65_536;
  const initial = await fetchRangeBytes(url, 0, firstWindow - 1, fetchFn);
  if (!initial || initial.bytes.length < 12) {
    return { ok: false, error: "تعذّر قراءة ملف الفيديو المرفوع للتحقق منه." };
  }

  const totalSize = initial.totalSize ?? initial.bytes.length;
  if (totalSize <= 0 || totalSize > REEL_MAX_SIZE_BYTES) {
    return { ok: false, error: "حجم الفيديو يجب أن لا يتجاوز 100 ميجا." };
  }

  if (!hasMp4FtypHeader(initial.bytes)) {
    return { ok: false, error: "الملف المرفوع ليس فيديو MP4 صالحاً." };
  }

  let durationSeconds: number | null = parseMp4DurationFromBuffer(initial.bytes);

  if (durationSeconds === null) {
    // Walk top-level MP4 boxes via tiny range requests to locate moov (e.g. when mdat precedes moov).
    let offset = 0;
    for (let hops = 0; hops < 32 && offset + 8 <= totalSize; hops += 1) {
      let headerBytes: Uint8Array;
      if (offset + 16 <= initial.bytes.length) {
        headerBytes = initial.bytes.subarray(offset, offset + 16);
      } else {
        const peek = await fetchRangeBytes(url, offset, Math.min(totalSize - 1, offset + 15), fetchFn);
        if (!peek || peek.bytes.length < 8) break;
        headerBytes = peek.bytes;
      }

      const box = parseBoxHeader(headerBytes, 0, totalSize - offset);
      if (!box || box.size <= 0) break;

      if (box.type === "moov") {
        const payloadStart = offset + box.headerSize;
        const maxRead = Math.min(totalSize - 1, payloadStart + Math.min(box.size - box.headerSize, 262_144) - 1);
        const moovChunk = await fetchRangeBytes(url, payloadStart, maxRead, fetchFn);
        if (moovChunk) {
          durationSeconds = parseMvhdDurationFromMoovPayload(moovChunk.bytes);
        }
        break;
      }

      offset += box.size;
    }
  }

  if (durationSeconds === null || !Number.isFinite(durationSeconds)) {
    return { ok: false, error: "تعذّر قراءة مدة فيديو MP4. أعد تصدير الفيديو بصيغة MP4 (H.264) وحاول مجدداً." };
  }

  if (durationSeconds < REEL_MIN_DURATION_SECONDS || durationSeconds > REEL_MAX_DURATION_SECONDS) {
    return { ok: false, error: "مدة الريل يجب أن تكون بين 3 ثوانٍ و90 ثانية." };
  }

  return { ok: true, sizeBytes: totalSize, durationSeconds: Math.round(durationSeconds * 10) / 10 };
}

// --- Instagram Graph API Reels + Facebook Video state machine ---

async function graphRequest(
  path: string,
  init: RequestInit | undefined,
  deps: ReelPublishDeps
): Promise<{ ok: boolean; body: Record<string, unknown> }> {
  const base = (deps.graphBase || GRAPH_API_BASE).replace(/\/$/, "");
  const fetchFn = deps.fetchFn || (fetch as unknown as GraphFetchFn);
  const res = await fetchFn(`${base}/${path}`, init);
  const raw = await res.json().catch(() => ({}));
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return { ok: res.ok, body };
}

export async function createReelContainer(
  input: {
    igUserId: string;
    videoUrl: string;
    caption: string;
    shareToFeed: boolean;
    coverUrl?: string;
    token: string;
  },
  deps: ReelPublishDeps = {}
): Promise<{ id?: string; error?: string }> {
  const fields: Record<string, string> = {
    media_type: "REELS",
    video_url: input.videoUrl,
    caption: input.caption,
    share_to_feed: input.shareToFeed ? "true" : "false",
    access_token: input.token,
  };
  const cover = (input.coverUrl || "").trim();
  if (cover) {
    fields.cover_url = cover;
  }

  const { ok, body } = await graphRequest(
    `${input.igUserId}/media`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    },
    deps
  );

  if (!ok || typeof body.id !== "string") {
    return { error: formatReelGraphError(body, "تعذّر إنشاء حاوية الريل على إنستقرام") };
  }
  return { id: body.id };
}

export async function pollReelContainerStatus(
  containerId: string,
  token: string,
  deps: ReelPublishDeps = {}
): Promise<
  | { state: "finished"; statusCode: string }
  | { state: "processing" }
  | { state: "error"; error: string }
> {
  const sleepFn = deps.sleepFn || defaultSleep;
  const nowFn = deps.nowFn || Date.now;
  const pollIntervalMs = deps.pollIntervalMs ?? REEL_POLL_INTERVAL_MS;
  const maxWaitMs = deps.maxWaitMs ?? REEL_POLL_MAX_WAIT_MS;
  const startedAt = nowFn();

  while (true) {
    const { ok, body } = await graphRequest(
      `${containerId}?fields=status_code,status`,
      { headers: { Authorization: `Bearer ${token}` } },
      deps
    );
    if (!ok) {
      return {
        state: "error",
        error: formatReelGraphError(body, "تعذّر التحقق من حالة حاوية الريل"),
      };
    }

    const code = typeof body.status_code === "string" ? body.status_code.toUpperCase() : "";
    if (code === "FINISHED" || code === "PUBLISHED") {
      return { state: "finished", statusCode: code };
    }
    if (code === "ERROR") {
      const detail = typeof body.status === "string" && body.status.trim() ? ` (${body.status.trim()})` : "";
      return {
        state: "error",
        error: `فشلت معالجة فيديو الريل على إنستقرام. تأكد أن الفيديو بصيغة MP4 وبمدة بين 3 و90 ثانية وبرابط عام صالح.${detail}`,
      };
    }
    if (code === "EXPIRED") {
      return {
        state: "error",
        error: "انتهت صلاحية حاوية الريل على إنستقرام. أعد جدولة الريل للمحاولة من جديد.",
      };
    }

    const elapsed = nowFn() - startedAt;
    if (elapsed >= maxWaitMs || elapsed + pollIntervalMs > maxWaitMs) {
      return { state: "processing" };
    }

    await sleepFn(pollIntervalMs);
  }
}

export async function publishReelContainer(
  igUserId: string,
  containerId: string,
  token: string,
  deps: ReelPublishDeps = {}
): Promise<{ mediaId?: string; error?: string }> {
  const { ok, body } = await graphRequest(
    `${igUserId}/media_publish`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ creation_id: containerId, access_token: token }),
    },
    deps
  );

  if (!ok || typeof body.id !== "string") {
    return { error: formatReelGraphError(body, "تعذّر نشر الريل على إنستقرام") };
  }
  return { mediaId: body.id };
}

export async function publishFacebookVideo(
  input: {
    pageId: string;
    videoUrl: string;
    caption: string;
    token: string;
  },
  deps: ReelPublishDeps = {}
): Promise<{ postId?: string; error?: string }> {
  const { ok, body } = await graphRequest(
    `${input.pageId}/videos`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        file_url: input.videoUrl,
        description: input.caption,
        published: "true",
        access_token: input.token,
      }),
    },
    deps
  );

  if (!ok) {
    return { error: formatReelGraphError(body, "تعذّر نشر الفيديو على فيسبوك") };
  }
  const postId = typeof body.id === "string" ? body.id : typeof body.post_id === "string" ? body.post_id : "";
  return { postId };
}

export async function executeReelPublishStep(
  input: ReelPublishInput,
  deps: ReelPublishDeps = {}
): Promise<ReelPublishResult> {
  let containerId = (input.existingContainerId || "").trim();

  if (!containerId) {
    const created = await createReelContainer(
      {
        igUserId: input.igUserId,
        videoUrl: input.videoUrl,
        caption: input.caption,
        shareToFeed: input.shareToFeed,
        coverUrl: input.coverUrl,
        token: input.token,
      },
      deps
    );
    if (created.error || !created.id) {
      return { status: "FAILED", error: created.error || "تعذّر إنشاء حاوية الريل على إنستقرام" };
    }
    containerId = created.id;
    if (input.onContainerCreated) {
      await input.onContainerCreated(containerId);
    }
  }

  const polled = await pollReelContainerStatus(containerId, input.token, deps);
  if (polled.state === "error") {
    return { status: "FAILED", containerId, error: polled.error };
  }
  if (polled.state === "processing") {
    return { status: "PROCESSING", containerId };
  }

  let igMediaId = containerId;
  if (polled.statusCode !== "PUBLISHED") {
    const published = await publishReelContainer(input.igUserId, containerId, input.token, deps);
    if (published.error || !published.mediaId) {
      return { status: "FAILED", containerId, error: published.error || "تعذّر نشر الريل على إنستقرام" };
    }
    igMediaId = published.mediaId;
  }

  let fbPostId = "";
  let warning: string | undefined;
  if (input.alsoFacebook && input.pageId) {
    const fb = await publishFacebookVideo(
      {
        pageId: input.pageId,
        videoUrl: input.videoUrl,
        caption: input.caption,
        token: input.token,
      },
      deps
    );
    if (fb.error) {
      warning = `إنستقرام نُشر. فيسبوك: ${fb.error}`;
    } else {
      fbPostId = fb.postId || "";
    }
  }

  return {
    status: "PUBLISHED",
    containerId,
    igMediaId,
    fbPostId,
    warning,
  };
}

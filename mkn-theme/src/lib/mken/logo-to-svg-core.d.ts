export const MAX_LOGO_SVG_INPUT_BYTES: number;
export const MAX_LOGO_SVG_OUTPUT_BYTES: number;
export const MAX_LOGO_SVG_DIMENSION: number;
export const LOGO_STORAGE_BUCKET: string;
export const CLIENT_SLUG_REGEX: RegExp;
export const ALLOWED_RASTER_MIMES: Set<string>;

export interface PlatformLogoSessionLike {
  role?: string | null;
  access?: string;
  queueRole?: string | null;
}

export function canAccessPlatformLogoAdmin(
  session: PlatformLogoSessionLike | null | undefined
): boolean;

export function isValidClientSlug(slug: unknown): boolean;

export function detectRasterMime(
  input: Uint8Array | Buffer
): "image/png" | "image/jpeg" | "image/webp" | null;

export function hasUnsafeCssReference(value: string): boolean;

export function hasUnsafeSvgContent(svg: string): boolean;

export function sanitizeLogoSvg(rawSvg: string): string;

export function convertRasterLogoToSvg(inputBuffer: Uint8Array | Buffer): Promise<string>;

export interface LogoToSvgHandlerResult {
  status: number;
  body: {
    success: boolean;
    svg?: string;
    logo?: string;
    url?: string;
    message?: string;
  };
}

export function handleLogoToSvgPost(
  request: Request,
  deps?: {
    readSession?: () => Promise<PlatformLogoSessionLike | null>;
    convertFn?: (buffer: Buffer) => Promise<string>;
  }
): Promise<LogoToSvgHandlerResult>;

export function handleLogoToSvgPut(
  request: Request,
  deps?: {
    readSession?: () => Promise<PlatformLogoSessionLike | null>;
    isPlatformSlug?: (slug: string) => boolean;
    fetchTenantRow?: (slug: string) => Promise<unknown>;
    getStorageDb?: () => unknown;
    updateTenantLogo?: (
      slug: string,
      logo: string
    ) => Promise<{ client?: unknown; error?: string }>;
    upsertPlatformLogo?: (logo: string) => Promise<{ logo?: string; error?: string }>;
  }
): Promise<LogoToSvgHandlerResult>;

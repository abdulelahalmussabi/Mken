export const MAX_LOGO_SVG_INPUT_BYTES: number;
export const MAX_LOGO_SVG_OUTPUT_BYTES: number;
export const MAX_LOGO_SVG_DIMENSION: number;
export const LOGO_STORAGE_BUCKET: string;
export const ALLOWED_RASTER_MIMES: Set<string>;

export interface PlatformLogoSessionLike {
  role?: string | null;
  access?: string;
  queueRole?: string | null;
}

export function canAccessPlatformLogoAdmin(
  session: PlatformLogoSessionLike | null | undefined
): boolean;

export function detectRasterMime(
  input: Uint8Array | Buffer
): "image/png" | "image/jpeg" | "image/webp" | null;

export function hasUnsafeSvgContent(svg: string): boolean;

export function sanitizeLogoSvg(rawSvg: string): string;

export function convertRasterLogoToSvg(inputBuffer: Uint8Array | Buffer): Promise<string>;

export interface LogoToSvgHandlerResult {
  status: number;
  body: {
    success: boolean;
    svg?: string;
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

export function extractSupabaseBucketFromUrl(url: string | null | undefined): string | null;

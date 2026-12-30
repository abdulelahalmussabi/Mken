#!/usr/bin/env node
/**
 * Reusable seamless-loop hero background video prep utility for Mken storefronts.
 *
 * Uses local `ffmpeg` and `ffprobe` (zero extra npm dependencies, Linux & Windows).
 * Supports two seamless loop modes:
 *   - `boomerang` (default): plays forward then reversed with duplicate turn-around
 *     and loop-seam boundary frames trimmed so there is zero pause/stutter.
 *   - `crossfade`: blends the last `--fade` seconds into the first `--fade` seconds
 *     using `xfade=transition=fade` for smooth continuous-motion loops.
 *
 * Encodes H.264 (`libx264`, `yuv420p`, `-movflags +faststart`, `-an` by default),
 * stepping CRF and optionally scaling width down to hit `--max-size-mb`, and
 * extracts a WebP poster image from frame 0.
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const VALID_MODES = ["boomerang", "crossfade"];

export const DEFAULTS = {
  mode: "boomerang",
  fade: 0.7,
  maxSizeMb: 1.0,
  width: 1280,
  fps: 24,
  keepAudio: false,
};

/**
 * Computes the default poster path `<output without .mp4>-poster.webp`.
 */
export function defaultPosterPath(outputPath) {
  const cleaned = String(outputPath || "").trim();
  if (!cleaned) return "";
  if (/\.mp4$/i.test(cleaned)) {
    return cleaned.replace(/\.mp4$/i, "-poster.webp");
  }
  return `${cleaned}-poster.webp`;
}

export function formatHelp() {
  return [
    "Mken Seamless-Loop Hero Video Prep (ffmpeg/ffprobe)",
    "",
    "Usage:",
    "  node scripts/prepare-hero-video.mjs --input <src> --output <out.mp4> [options]",
    "",
    "Required:",
    "  --input <path>            Source video file path",
    "  --output <path.mp4>       Destination MP4 file path",
    "",
    "Options:",
    "  --poster <path.webp>      WebP poster output path (default: <output>-poster.webp)",
    "  --mode boomerang|crossfade Loop mode (default: boomerang)",
    "  --fade <seconds>          Crossfade overlap duration in seconds (default: 0.7)",
    "  --max-size-mb <number>    Target max MP4 size in MB (default: 1.0)",
    "  --width <px>              Target max video width in px (default: 1280)",
    "  --fps <number>            Output frame rate (default: 24)",
    "  --keep-audio              Preserve audio track instead of stripping with -an",
    "  --help, -h                Show this help message",
    "",
    "Examples:",
    "  node scripts/prepare-hero-video.mjs --input raw.mp4 --output hero.mp4",
    "  node scripts/prepare-hero-video.mjs --input raw.mp4 --output hero.mp4 --mode crossfade --fade 0.8 --max-size-mb 1.2",
  ].join("\n");
}

function parsePositiveNumber(name, raw) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`Invalid value for ${name}: ${raw} (expected a positive number)`);
  }
  return num;
}

/**
 * Pure CLI argument parser. Supports `--flag value` and `--flag=value`.
 */
export function parseArgs(argv) {
  const args = Array.isArray(argv) ? argv : [];
  const opts = {
    input: "",
    output: "",
    poster: "",
    mode: DEFAULTS.mode,
    fade: DEFAULTS.fade,
    maxSizeMb: DEFAULTS.maxSizeMb,
    width: DEFAULTS.width,
    fps: DEFAULTS.fps,
    keepAudio: DEFAULTS.keepAudio,
    help: false,
  };

  for (let i = 0; i < args.length; i++) {
    const token = String(args[i]);
    if (token === "--help" || token === "-h") {
      opts.help = true;
      continue;
    }
    if (token === "--keep-audio") {
      opts.keepAudio = true;
      continue;
    }

    let key = token;
    let value;
    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      key = token.slice(0, eqIdx);
      value = token.slice(eqIdx + 1);
    } else if (token.startsWith("--")) {
      value = args[i + 1];
      if (value === undefined || String(value).startsWith("--")) {
        throw new Error(`Missing value for ${key}`);
      }
      i += 1;
    } else {
      throw new Error(`Unexpected positional argument: ${token}`);
    }

    switch (key) {
      case "--input":
        opts.input = String(value).trim();
        break;
      case "--output":
        opts.output = String(value).trim();
        break;
      case "--poster":
        opts.poster = String(value).trim();
        break;
      case "--mode": {
        const mode = String(value).trim().toLowerCase();
        if (!VALID_MODES.includes(mode)) {
          throw new Error(`Invalid --mode "${value}". Expected: ${VALID_MODES.join(" | ")}`);
        }
        opts.mode = mode;
        break;
      }
      case "--fade":
        opts.fade = parsePositiveNumber("--fade", value);
        break;
      case "--max-size-mb":
        opts.maxSizeMb = parsePositiveNumber("--max-size-mb", value);
        break;
      case "--width": {
        const width = Math.round(parsePositiveNumber("--width", value));
        if (width < 160) {
          throw new Error(`--width must be at least 160px (got ${value})`);
        }
        opts.width = width % 2 === 0 ? width : width - 1;
        break;
      }
      case "--fps":
        opts.fps = parsePositiveNumber("--fps", value);
        break;
      default:
        throw new Error(`Unknown option: ${key}`);
    }
  }

  if (!opts.help) {
    if (!opts.input) throw new Error("Missing required option: --input <path>");
    if (!opts.output) throw new Error("Missing required option: --output <path.mp4>");
    if (!opts.poster) {
      opts.poster = defaultPosterPath(opts.output);
    }
  }

  return opts;
}

function formatSeconds(sec) {
  return Number(sec).toFixed(3);
}

/**
 * Shared scale + CFR normalization snippet ensuring even dimensions for yuv420p/H.264.
 */
export function buildPreprocessChain({ width = DEFAULTS.width, fps = DEFAULTS.fps } = {}) {
  const evenWidth = Math.max(160, Math.floor(width / 2) * 2);
  return `fps=${fps},scale='min(${evenWidth},trunc(iw/2)*2)':-2:flags=lanczos,setsar=1`;
}

/**
 * Builds the FFmpeg filter_complex graph for seamless boomerang playback:
 * Forward frames:  0, 1, ..., N-2, N-1
 * Reversed frames: N-2, ..., 2, 1  (trims duplicate turn-around frame N-1 AND loop-point frame 0)
 * Concat output:   0, 1, ..., N-1, N-2, ..., 1 -> loops cleanly back to 0.
 */
export function buildBoomerangFilter({ width = DEFAULTS.width, fps = DEFAULTS.fps } = {}) {
  const pre = buildPreprocessChain({ width, fps });
  return (
    `[0:v]${pre},split=2[fwd][rev_in];` +
    `[rev_in]trim=start_frame=1,setpts=PTS-STARTPTS,reverse,trim=start_frame=1,setpts=PTS-STARTPTS[rev];` +
    `[fwd][rev]concat=n=2:v=1:a=0,format=yuv420p[vout]`
  );
}

/**
 * Builds the FFmpeg filter_complex graph for seamless crossfade looping:
 * Plays [fade..duration] then crossfades the tail [duration-fade..duration] into
 * [0..fade] via `xfade=transition=fade`, ending on the exact frame at t=fade so
 * looping back to t=0 (original frame t=fade) has zero jump.
 */
export function buildCrossfadeFilter({
  width = DEFAULTS.width,
  fps = DEFAULTS.fps,
  durationSec,
  fadeSec = DEFAULTS.fade,
} = {}) {
  const duration = Number(durationSec);
  if (!Number.isFinite(duration) || duration <= 0.4) {
    throw new Error(
      `Crossfade mode requires source duration > 0.4s (got ${durationSec})`
    );
  }
  const requestedFade = Number(fadeSec);
  if (!Number.isFinite(requestedFade) || requestedFade <= 0) {
    throw new Error(`Invalid fade duration: ${fadeSec}`);
  }
  const maxSafeFade = Math.max(0.1, duration / 2 - 0.05);
  const effectiveFade = Math.min(requestedFade, maxSafeFade);
  const offset = Math.max(0, duration - 2 * effectiveFade);

  const pre = buildPreprocessChain({ width, fps });
  const fStr = formatSeconds(effectiveFade);
  const dStr = formatSeconds(duration);
  const offStr = formatSeconds(offset);

  return (
    `[0:v]${pre},format=yuv420p,split=2[a][b];` +
    `[a]trim=start=${fStr}:end=${dStr},setpts=PTS-STARTPTS,fps=${fps},settb=AVTB[body];` +
    `[b]trim=start=0:end=${fStr},setpts=PTS-STARTPTS,fps=${fps},settb=AVTB[head];` +
    `[body][head]xfade=transition=fade:duration=${fStr}:offset=${offStr},format=yuv420p[vout]`
  );
}

/**
 * Returns the ordered CRF / width fallback attempts to reach `<= --max-size-mb`.
 */
export function buildEncodeAttempts({ width = DEFAULTS.width } = {}) {
  const baseWidth = Math.max(160, Math.floor(width / 2) * 2);
  const attempts = [
    { width: baseWidth, crf: 24 },
    { width: baseWidth, crf: 27 },
    { width: baseWidth, crf: 30 },
    { width: baseWidth, crf: 33 },
  ];
  if (baseWidth > 960) {
    attempts.push(
      { width: 960, crf: 28 },
      { width: 960, crf: 31 },
      { width: 960, crf: 34 }
    );
  }
  if (baseWidth > 720) {
    attempts.push({ width: 720, crf: 32 }, { width: 720, crf: 35 });
  }
  return attempts;
}

/**
 * Builds the complete FFmpeg CLI argument list for a single video encode pass.
 */
export function buildFfmpegArgs({
  input,
  output,
  filterComplex,
  crf = 24,
  keepAudio = false,
}) {
  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    input,
    "-filter_complex",
    filterComplex,
    "-map",
    "[vout]",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    String(crf),
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
  ];
  if (keepAudio) {
    args.push("-map", "0:a?", "-c:a", "aac", "-b:a", "96k", "-shortest");
  } else {
    args.push("-an");
  }
  args.push(output);
  return args;
}

/**
 * Builds the FFmpeg CLI arguments to extract a WebP poster image from frame 0.
 */
export function buildPosterFfmpegArgs({ input, poster }) {
  return [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    input,
    "-frames:v",
    "1",
    "-c:v",
    "libwebp",
    "-quality",
    "82",
    poster,
  ];
}

function getBinary(envKey, fallback) {
  const custom = process.env[envKey];
  return custom && custom.trim() ? custom.trim() : fallback;
}

function runCommand(bin, args, label) {
  const result = spawnSync(bin, args, { encoding: "utf8" });
  if (result.error) {
    if (result.error.code === "ENOENT") {
      throw new Error(
        `Required binary "${bin}" was not found on PATH. Install FFmpeg (ffmpeg + ffprobe) and retry.`
      );
    }
    throw new Error(`${label} failed to spawn: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const details = (result.stderr || result.stdout || "").trim();
    throw new Error(`${label} exited with code ${result.status}${details ? `: ${details}` : ""}`);
  }
  return result;
}

function probeDurationSeconds(inputPath) {
  const ffprobe = getBinary("FFPROBE_PATH", "ffprobe");
  const res = runCommand(
    ffprobe,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      inputPath,
    ],
    "ffprobe"
  );
  const seconds = Number(String(res.stdout || "").trim());
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`Could not determine video duration via ffprobe for "${inputPath}"`);
  }
  return seconds;
}

export function prepareHeroVideo(opts) {
  const inputPath = path.resolve(opts.input);
  const outputPath = path.resolve(opts.output);
  const posterPath = path.resolve(opts.poster || defaultPosterPath(opts.output));

  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input file not found: ${inputPath}`);
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.mkdirSync(path.dirname(posterPath), { recursive: true });

  const ffmpeg = getBinary("FFMPEG_PATH", "ffmpeg");
  const durationSec = probeDurationSeconds(inputPath);
  const maxBytes = Math.floor(opts.maxSizeMb * 1024 * 1024);
  const attempts = buildEncodeAttempts({ width: opts.width });

  let finalSize = 0;
  let chosenAttempt = attempts[0];

  for (const attempt of attempts) {
    const filterComplex =
      opts.mode === "crossfade"
        ? buildCrossfadeFilter({
            width: attempt.width,
            fps: opts.fps,
            durationSec,
            fadeSec: opts.fade,
          })
        : buildBoomerangFilter({
            width: attempt.width,
            fps: opts.fps,
          });

    const args = buildFfmpegArgs({
      input: inputPath,
      output: outputPath,
      filterComplex,
      crf: attempt.crf,
      keepAudio: opts.keepAudio,
    });

    runCommand(ffmpeg, args, `ffmpeg (width=${attempt.width}, crf=${attempt.crf})`);
    const size = fs.statSync(outputPath).size;
    finalSize = size;
    chosenAttempt = attempt;

    if (size <= maxBytes) {
      break;
    }
  }

  const posterArgs = buildPosterFfmpegArgs({
    input: outputPath,
    poster: posterPath,
  });
  runCommand(ffmpeg, posterArgs, "ffmpeg poster extraction");

  const finalMb = (finalSize / (1024 * 1024)).toFixed(2);
  const posterKb = (fs.statSync(posterPath).size / 1024).toFixed(1);

  return {
    outputPath,
    posterPath,
    sizeBytes: finalSize,
    sizeMb: Number(finalMb),
    posterKb: Number(posterKb),
    attempt: chosenAttempt,
    withinBudget: finalSize <= maxBytes,
  };
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(formatHelp());
      process.exit(0);
    }

    const result = prepareHeroVideo(opts);
    console.log(
      `Prepared hero video (${opts.mode}): ${result.outputPath} (${result.sizeMb} MB, width=${result.attempt.width}, crf=${result.attempt.crf})`
    );
    console.log(`Extracted WebP poster: ${result.posterPath} (${result.posterKb} KB)`);
    if (!result.withinBudget) {
      console.warn(
        `Warning: Output size (${result.sizeMb} MB) still exceeds target --max-size-mb (${opts.maxSizeMb} MB). Consider trimming input duration.`
      );
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    console.error("Run with --help for usage.");
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}

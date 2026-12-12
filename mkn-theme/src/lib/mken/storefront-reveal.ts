/**
 * Shared scroll-reveal motion for tenant home sections below the hero.
 * The hero itself stays immediate — these values are only for lower sections.
 */

export const REVEAL_EASE = [0.22, 1, 0.36, 1] as const;
export const REVEAL_DURATION = 1.05;
export const REVEAL_RISE = 50;
export const REVEAL_STAGGER = 0.12;

/**
 * `amount: "some"` (IntersectionObserver threshold 0) so a section taller than
 * a short phone viewport can still reveal. The negative bottom margin holds
 * the reveal until the block is clearly inside the viewport, not a sliver
 * at the edge.
 */
export const REVEAL_VIEWPORT = {
  once: true as const,
  amount: "some" as const,
  margin: "0px 0px -12% 0px",
};

export interface RevealMotion {
  /** When false, render the content immediately with no hidden state. */
  animate: boolean;
  opacity: number;
  y: number;
  duration: number;
  delay: number;
  ease: readonly [number, number, number, number];
}

/**
 * Reduced-motion and the pre-hydration frame stay fully visible.
 * Hidden offset is only applied once JS is allowed to animate and the
 * block is not yet in view — callers must not SSR this hidden state.
 */
export function revealMotion(opts: {
  reduced: boolean | null;
  inView: boolean;
  delay?: number;
  rise?: number;
}): RevealMotion {
  const delay = opts.delay ?? 0;
  const rise = opts.rise ?? REVEAL_RISE;
  if (opts.reduced !== false) {
    return { animate: false, opacity: 1, y: 0, duration: 0, delay: 0, ease: REVEAL_EASE };
  }
  if (!opts.inView) {
    return { animate: true, opacity: 0, y: rise, duration: 0, delay: 0, ease: REVEAL_EASE };
  }
  return { animate: true, opacity: 1, y: 0, duration: REVEAL_DURATION, delay, ease: REVEAL_EASE };
}

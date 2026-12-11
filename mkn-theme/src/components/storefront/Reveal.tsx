"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { animate, useReducedMotion } from "framer-motion";
import {
  REVEAL_DURATION,
  REVEAL_EASE,
  REVEAL_RISE,
  REVEAL_VIEWPORT,
} from "@/lib/mken/storefront-reveal";

type RevealTag = "div" | "section" | "footer";

export interface RevealProps {
  children: ReactNode;
  className?: string;
  delay?: number;
  y?: number;
  as?: RevealTag;
  /** Skip motion and render the plain element. Used for inner pages. */
  disabled?: boolean;
  style?: CSSProperties;
}

/**
 * Scroll reveal that never ships `opacity: 0` in the server HTML.
 * The element is a plain tag until an IntersectionObserver (after mount)
 * asks framer-motion to ease it in. Reduced motion and no-JS leave it as-is.
 */
export function Reveal({
  children,
  className,
  delay = 0,
  y = REVEAL_RISE,
  as = "div",
  disabled = false,
  style,
}: RevealProps) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (disabled || reduce !== false) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    let played = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (played || !entries.some((entry) => entry.isIntersecting)) return;
        played = true;
        io.disconnect();
        animate(
          el,
          { opacity: [0, 1], y: [y, 0] },
          { duration: REVEAL_DURATION, delay, ease: [...REVEAL_EASE] }
        );
      },
      { root: null, rootMargin: REVEAL_VIEWPORT.margin, threshold: 0 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [delay, disabled, reduce, y]);

  const classNames = `storefront-reveal ${className || ""}`.trim();
  const setRef = (node: HTMLElement | null) => {
    ref.current = node;
  };

  if (as === "section") {
    return (
      <section ref={setRef} className={classNames} style={style}>
        {children}
      </section>
    );
  }
  if (as === "footer") {
    return (
      <footer ref={setRef} className={classNames} style={style}>
        {children}
      </footer>
    );
  }
  return (
    <div ref={setRef} className={classNames} style={style}>
      {children}
    </div>
  );
}

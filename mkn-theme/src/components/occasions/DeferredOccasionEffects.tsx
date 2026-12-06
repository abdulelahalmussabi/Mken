"use client";

import dynamic from "next/dynamic";

const OccasionParticleCanvas = dynamic(
  () => import("@/components/occasions/OccasionParticleCanvas").then((mod) => mod.OccasionParticleCanvas),
  { ssr: false }
);

const OccasionFloatingButton = dynamic(
  () => import("@/components/occasions/OccasionFloatingButton").then((mod) => mod.OccasionFloatingButton),
  { ssr: false }
);

const OccasionShowcaseModal = dynamic(
  () => import("@/components/occasions/OccasionShowcaseModal").then((mod) => mod.OccasionShowcaseModal),
  { ssr: false }
);

/** Decorative occasion UI. Loaded after the first paint so it stays off the LCP path. */
export function DeferredOccasionEffects() {
  return (
    <>
      <OccasionParticleCanvas />
      <OccasionFloatingButton />
      <OccasionShowcaseModal />
    </>
  );
}

import React from "react";

export default function SubscriberLoading() {
  return (
    <div className="min-h-screen bg-theme-main text-foreground p-6 md:p-12 space-y-8 animate-pulse">
      {/* Header Skeleton */}
      <div className="max-w-4xl mx-auto space-y-4 text-center">
        <div className="h-10 w-2/3 bg-surface-2 rounded-2xl mx-auto" />
        <div className="h-5 w-1/2 bg-surface-2/70 rounded-xl mx-auto" />
      </div>

      {/* Banner Skeleton */}
      <div className="max-w-4xl mx-auto h-48 bg-surface border border-line rounded-3xl" />

      {/* Grid Skeleton */}
      <div className="max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="h-40 bg-surface border border-line rounded-3xl" />
        <div className="h-40 bg-surface border border-line rounded-3xl" />
        <div className="h-40 bg-surface border border-line rounded-3xl" />
        <div className="h-40 bg-surface border border-line rounded-3xl" />
      </div>
    </div>
  );
}

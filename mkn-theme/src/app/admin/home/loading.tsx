export default function AdminHomeLoading() {
  return (
    <div className="space-y-4 text-right" aria-busy="true" aria-label="جارٍ تحميل اليوم">
      <div className="h-10 w-40 animate-pulse rounded-2xl bg-slate-800" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="h-24 animate-pulse rounded-3xl bg-slate-800" />
        <div className="h-24 animate-pulse rounded-3xl bg-slate-900" />
        <div className="h-24 animate-pulse rounded-3xl bg-slate-900" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="h-28 animate-pulse rounded-3xl bg-slate-900" />
        <div className="h-28 animate-pulse rounded-3xl bg-slate-900" />
        <div className="h-28 animate-pulse rounded-3xl bg-slate-900" />
        <div className="h-28 animate-pulse rounded-3xl bg-slate-900" />
      </div>
      <div className="h-48 animate-pulse rounded-3xl bg-slate-900" />
      <div className="h-40 animate-pulse rounded-3xl bg-slate-900" />
    </div>
  );
}

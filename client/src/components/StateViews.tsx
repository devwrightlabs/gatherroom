import { AlertCircle, CheckCircle2, RefreshCw, Sparkles } from 'lucide-react';

export function LoadingSkeletonGrid({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="rounded-2xl border border-[#14162B]/10 bg-white p-4 shadow-xs">
          <div className="skeleton-shimmer h-36 w-full rounded-xl" />
          <div className="skeleton-shimmer mt-4 h-5 w-3/4 rounded-md" />
          <div className="skeleton-shimmer mt-2 h-4 w-1/2 rounded-md" />
          <div className="skeleton-shimmer mt-4 h-11 w-full rounded-xl" />
        </div>
      ))}
    </div>
  );
}

export function EmptyStateCard({
  title,
  description,
  ctaLabel,
  onCta,
}: {
  title: string;
  description: string;
  ctaLabel: string;
  onCta: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#14162B]/20 bg-white px-6 py-10 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F05A3B]/10 text-[#F05A3B]">
        <Sparkles className="h-6 w-6" aria-hidden="true" />
      </div>
      <h3 className="mt-4 text-lg font-bold text-[#14162B]">{title}</h3>
      <p className="mt-2 max-w-sm text-sm text-[#525870]">{description}</p>
      <button
        type="button"
        onClick={onCta}
        className="mt-6 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[#F05A3B] px-6 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-[#D94527]"
      >
        {ctaLabel}
      </button>
    </div>
  );
}

export function ErrorStateCard({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center rounded-2xl border border-[#F05A3B]/30 bg-white px-6 py-8 text-center"
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F05A3B]/10 text-[#F05A3B]">
        <AlertCircle className="h-6 w-6" aria-hidden="true" />
      </div>
      <h3 className="mt-3 text-lg font-bold text-[#14162B]">Could not load right now</h3>
      <p className="mt-1 max-w-md text-sm text-[#525870]">
        Your event data is safe. {message}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl bg-[#14162B] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#222645]"
      >
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        Retry
      </button>
    </div>
  );
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: { kind: 'success' | 'error'; text: string } | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;
  const isSuccess = toast.kind === 'success';
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-auto w-full shrink-0"
    >
      <div
        className={
          'flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-medium text-white shadow-xl ' +
          (isSuccess ? 'bg-[#14162B] border border-[#10B981]/50' : 'bg-[#B91C1C]')
        }
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {isSuccess ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[#10B981]" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-5 w-5 shrink-0 text-white" aria-hidden="true" />
          )}
          <span className="min-w-0 [overflow-wrap:anywhere]">{toast.text}</span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg px-2 text-xs font-semibold text-white/80 hover:text-white"
        >
          Close
        </button>
      </div>
    </div>
  );
}

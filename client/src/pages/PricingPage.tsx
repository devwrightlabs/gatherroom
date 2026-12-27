import { useState } from 'react';
import { AlertCircle, Check, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { PEGPAY_TIERS, type PegPayTier } from '../utils/pegpay';
import {
  formatPiAmount,
  quoteFreshnessLabel,
  useLivePegPayQuotes,
} from '../utils/liveQuote';
import { PegPayCheckoutModal } from '../components/PegPayCheckoutModal';
import { PiShareBanner } from '../components/PiShareBanner';
import { usePageMeta } from '../utils/api';

interface Props {
  onToast: (kind: 'success' | 'error', text: string) => void;
}

export function PricingPage({ onToast }: Props) {
  usePageMeta('Pi Event Passes & Packs | GatherRoom', {
    description: 'Non-custodial Pi-only Event Passes, Creator Trivia Packs, and Host Annual Passes powered by PegPay.',
  });

  const [selectedTier, setSelectedTier] = useState<PegPayTier | null>(null);
  const { status, book, retry } = useLivePegPayQuotes();
  const loading = status === 'loading';

  return (
    <main id="main" className="mx-auto max-w-6xl space-y-8 px-4 py-8">
      <section className="text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#14162B]/12 bg-white px-3.5 py-1.5 text-xs font-bold text-[#525870]">
          <Sparkles className="h-3.5 w-3.5 text-[#F05A3B]" aria-hidden="true" />
          Non-Custodial Pi Checkout • Powered by PegPay
        </span>
        <h1 className="mt-4 text-3xl font-black tracking-tight text-[#14162B] sm:text-4xl">
          Simple Pi Event Passes — No Subscriptions Required
        </h1>
        <p className="mx-auto mt-2 max-w-2xl text-sm text-[#525870] sm:text-base">
          Start free for up to 15 guests. Upgrade any celebration with a one-time Event Pass paid
          directly from your Pi Wallet. All prices are shown in Pi at live PegPay rates.
        </p>
      </section>

      {/* Live PegPay quote status: freshness pill on success, reassuring error + Retry on failure */}
      <div className="flex flex-col items-center gap-3" aria-live="polite">
        {loading && (
          <div className="flex items-center gap-2" aria-busy="true" data-testid="quote-loading">
            <span className="skeleton-shimmer h-7 w-40 rounded-full" aria-hidden="true" />
            <span className="sr-only">Loading live PegPay prices</span>
          </div>
        )}
        {status === 'ready' && book && (
          <div className="flex flex-wrap items-center justify-center gap-2" data-testid="quote-success">
            <span
              data-testid="rate-freshness-pill"
              className="inline-flex min-h-[28px] items-center gap-1.5 rounded-full border border-[#10B981]/30 bg-[#10B981]/10 px-3 py-1 text-xs font-bold text-[#065F46]"
            >
              <span className="h-2 w-2 rounded-full bg-[#10B981]" aria-hidden="true" />
              {quoteFreshnessLabel(book)}
            </span>
            <span className="text-xs font-semibold text-[#525870]">Powered by PegPay</span>
          </div>
        )}
        {status === 'error' && book && (
          <div
            role="alert"
            data-testid="quote-error"
            className="flex w-full max-w-2xl flex-col items-center gap-3 rounded-2xl border border-[#F05A3B]/30 bg-white p-4 text-center sm:flex-row sm:text-left"
          >
            <AlertCircle className="h-6 w-6 shrink-0 text-[#F05A3B]" aria-hidden="true" />
            <p className="flex-1 text-sm text-[#14162B]">
              <strong>Live PegPay prices could not load.</strong> Nothing was charged. Showing{' '}
              {book.origin === 'cached' ? 'your last cached PegPay quote' : 'a reference estimate'}, clearly
              labeled below. Retry to load the live Pi amount.
            </p>
            <button
              type="button"
              onClick={retry}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl bg-[#14162B] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#23274A]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Retry
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {PEGPAY_TIERS.map((tier) => {
          const quote = book?.quotes[tier.sku];
          const showSkeleton = loading || !quote;
          const price = quote
            ? { subtotal: quote.piSubtotal, fee: quote.piNetworkFee, total: quote.piTotal }
            : { subtotal: '', fee: '', total: '' };
          const featured = tier.sku === 'event_pass';
          return (
            <article
              key={tier.sku}
              className={
                'flex flex-col justify-between rounded-3xl border p-6 shadow-xs ' +
                (featured
                  ? 'border-[#F05A3B] bg-[#14162B] text-white shadow-xl'
                  : 'border-[#14162B]/10 bg-white text-[#14162B]')
              }
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={
                      'rounded-full px-3 py-1 text-xs font-extrabold ' +
                      (featured
                        ? 'bg-[#F05A3B] text-white'
                        : 'bg-[#FAF8F5] text-[#525870]')
                    }
                  >
                    {tier.badge}
                  </span>
                  <span className={'text-xs font-semibold ' + (featured ? 'text-white/70' : 'text-[#525870]')}>
                    {tier.retentionLabel}
                  </span>
                </div>

                <h2 className="mt-4 text-xl font-black">{tier.name}</h2>

                <div className="mt-3 flex min-h-[40px] flex-wrap items-baseline gap-1.5">
                  {showSkeleton ? (
                    <span
                      className={'skeleton-shimmer h-9 w-36 rounded-lg ' + (featured ? 'opacity-40' : '')}
                      aria-hidden="true"
                      data-testid={'price-skeleton-' + tier.sku}
                    />
                  ) : (
                    <>
                      <span
                        data-testid={'price-' + tier.sku}
                        className={'text-3xl font-black ' + (featured ? 'text-[#EAB308]' : 'text-[#14162B]')}
                      >
                        {tier.usdCents === 0 ? 'Free' : formatPiAmount(price.subtotal)}
                      </span>
                      {tier.usdCents > 0 && (
                        <span className={'text-xs font-semibold ' + (featured ? 'text-white/70' : 'text-[#525870]')}>
                          + {formatPiAmount(price.fee)} network fee
                        </span>
                      )}
                    </>
                  )}
                </div>
                {!showSkeleton && tier.usdCents > 0 && status === 'error' && book && (
                  <span
                    className={
                      'mt-2 inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ' +
                      (featured ? 'bg-white/15 text-white' : 'bg-[#F05A3B]/10 text-[#B23A22]')
                    }
                  >
                    {quoteFreshnessLabel(book, tier.sku)} — not live
                  </span>
                )}

                <ul className="mt-5 space-y-2.5 text-sm">
                  {tier.highlights.map((h) => (
                    <li key={h} className="flex items-start gap-2">
                      <Check
                        className={'mt-0.5 h-4 w-4 shrink-0 ' + (featured ? 'text-[#10B981]' : 'text-[#F05A3B]')}
                        aria-hidden="true"
                      />
                      <span className={featured ? 'text-white/85' : 'text-[#525870]'}>{h}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                onClick={() => setSelectedTier(tier)}
                disabled={showSkeleton && tier.usdCents > 0}
                aria-busy={showSkeleton && tier.usdCents > 0}
                className={
                  'mt-6 inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl px-4 text-sm font-extrabold transition disabled:opacity-60 ' +
                  (featured
                    ? 'bg-[#F05A3B] text-white hover:bg-[#D94527]'
                    : 'bg-[#14162B] text-white hover:bg-[#23274A]')
                }
              >
                {tier.usdCents === 0
                  ? 'Start Free Room'
                  : showSkeleton
                    ? 'Loading live Pi price'
                    : 'Checkout ' + formatPiAmount(price.total)}
              </button>
            </article>
          );
        })}
      </div>

      {/* Zero-custody reassurance */}
      <section className="flex flex-col items-center gap-3 rounded-3xl border border-[#10B981]/25 bg-[#10B981]/8 p-6 text-center sm:flex-row sm:text-left">
        <ShieldCheck className="h-8 w-8 shrink-0 text-[#10B981]" aria-hidden="true" />
        <p className="text-sm text-[#14162B]">
          <strong>100% Non-Custodial Architecture:</strong> Platform passes settle directly via
          PegPay &amp; Pi Wallet. Optional guest-to-host Gift / Tip Jars inside event rooms use
          direct peer-to-peer host Pi Wallet QR codes — GatherRoom never custodies guest tips.
        </p>
      </section>

      <PiShareBanner onToast={onToast} />

      <PegPayCheckoutModal
        tier={selectedTier}
        onClose={() => setSelectedTier(null)}
        onSuccess={(msg) => onToast('success', msg)}
        initialBook={book}
      />
    </main>
  );
}

import { useState } from 'react';
import { Check, ShieldCheck, Sparkles } from 'lucide-react';
import { formatPiPrice, PEGPAY_TIERS, type PegPayTier } from '../utils/pegpay';
import { PegPayCheckoutModal } from '../components/PegPayCheckoutModal';
import { usePageMeta } from '../utils/api';

interface Props {
  onToast: (kind: 'success' | 'error', text: string) => void;
}

export function PricingPage({ onToast }: Props) {
  usePageMeta('Pi Event Passes & Packs | GatherRoom', {
    description: 'Non-custodial Pi-only Event Passes, Creator Trivia Packs, and Host Annual Passes powered by PegPay.',
  });

  const [selectedTier, setSelectedTier] = useState<PegPayTier | null>(null);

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

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {PEGPAY_TIERS.map((tier) => {
          const price = formatPiPrice(tier.usdCents);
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

                <div className="mt-3 flex items-baseline gap-1.5">
                  <span className={'text-3xl font-black ' + (featured ? 'text-[#EAB308]' : 'text-[#14162B]')}>
                    {tier.usdCents === 0 ? 'Free' : price.subtotal + ' Pi'}
                  </span>
                  {tier.usdCents > 0 && (
                    <span className={'text-xs font-semibold ' + (featured ? 'text-white/70' : 'text-[#525870]')}>
                      + 0.01 Pi network fee
                    </span>
                  )}
                </div>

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
                className={
                  'mt-6 inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl px-4 text-sm font-extrabold transition ' +
                  (featured
                    ? 'bg-[#F05A3B] text-white hover:bg-[#D94527]'
                    : 'bg-[#14162B] text-white hover:bg-[#23274A]')
                }
              >
                {tier.usdCents === 0 ? 'Start Free Room' : 'Checkout ' + price.total + ' Pi'}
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

      <PegPayCheckoutModal
        tier={selectedTier}
        onClose={() => setSelectedTier(null)}
        onSuccess={(msg) => onToast('success', msg)}
      />
    </main>
  );
}

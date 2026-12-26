import { useState } from 'react';
import { ShieldCheck, Sparkles } from 'lucide-react';
import { formatPiPrice, type PegPayTier } from '../utils/pegpay';
import { ApiError, apiJson } from '../utils/api';
import { signInWithPi } from '../utils/piSdk';

interface Props {
  tier: PegPayTier | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

/**
 * High-trust Pi checkout screen:
 * - Itemized summary with upfront fee & exact total in Pi (Pi-only display)
 * - Plain Pi Wallet reassurance
 * - Quiet text Cancel
 * - ONE thumb-zone CTA naming the exact Pi amount
 * - Subtle "Powered by PegPay" attribution
 */
export function PegPayCheckoutModal({ tier, onClose, onSuccess }: Props) {
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  if (!tier) return null;
  const price = formatPiPrice(tier.usdCents);
  const isFree = tier.usdCents <= 0;

  async function handleConfirm() {
    if (!tier) return;
    setSubmitting(true);
    setErr(null);
    try {
      const res = await apiJson<{ orderId: string; piTotal: string }>('/api/pegpay/checkout', {
        method: 'POST',
        body: JSON.stringify({ sku: tier.sku }),
      });
      setNeedsSignIn(false);
      onSuccess(
        isFree
          ? 'Activated Free Room pass — ready to host!'
          : 'Checkout ready in Pi Wallet for ' + res.piTotal + ' Pi (Order ' + res.orderId + ').'
      );
      onClose();
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 401) {
        setNeedsSignIn(true);
        setErr('Sign in with Pi to continue checkout. Nothing was charged and your selection is saved.');
      } else if (e instanceof ApiError && (e.status === 503 || e.code === 'BILLING_RAIL_UNAVAILABLE')) {
        setNeedsSignIn(false);
        setErr(
          'Pi checkout is not available right now. Nothing was charged, and your selection and event data are safe. Please try again later.'
        );
      } else {
        setErr(String(e?.message || 'Could not prepare checkout. Nothing was charged — please try again.'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignIn() {
    setSigningIn(true);
    try {
      await signInWithPi();
      setNeedsSignIn(false);
      setErr(null);
      await handleConfirm();
    } catch (e: any) {
      setErr(String(e?.message || 'Pi sign-in did not complete. Nothing was charged.'));
    } finally {
      setSigningIn(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pegpay-checkout-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#14162B]/65 p-4 backdrop-blur-xs sm:items-center"
    >
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F05A3B]/10 px-3 py-1 text-xs font-bold text-[#F05A3B]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {tier.badge}
            </span>
            <h2 id="pegpay-checkout-title" className="mt-2 text-xl font-extrabold text-[#14162B]">
              {tier.name}
            </h2>
          </div>
          <span className="rounded-full border border-[#14162B]/12 bg-[#FAF8F5] px-2.5 py-1 text-xs font-semibold text-[#525870]">
            Powered by PegPay
          </span>
        </div>

        {/* Itemized Summary */}
        <div className="mt-5 rounded-2xl border border-[#14162B]/10 bg-[#FAF8F5] p-4">
          <div className="flex items-center justify-between text-sm text-[#525870]">
            <span>{tier.name} ({tier.retentionLabel})</span>
            <span className="font-semibold text-[#14162B]">{price.subtotal} Pi</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-sm text-[#525870]">
            <span>Pi Network transaction fee</span>
            <span className="font-semibold text-[#14162B]">{price.fee} Pi</span>
          </div>
          <div className="my-3 border-t border-[#14162B]/10" />
          <div className="flex items-center justify-between text-base font-extrabold text-[#14162B]">
            <span>Exact Total</span>
            <span className="text-lg text-[#F05A3B]">{price.total} Pi</span>
          </div>
        </div>

        {/* Plain Pi Wallet Reassurance */}
        <div className="mt-4 flex items-start gap-2.5 rounded-2xl bg-[#10B981]/10 p-3.5 text-xs text-[#065F46]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#10B981]" aria-hidden="true" />
          <p>
            <strong>Non-custodial Pi Wallet checkout.</strong> You review and approve the exact Pi
            amount directly inside your Pi Wallet. GatherRoom never holds your keys or funds.
          </p>
        </div>

        {err && (
          <div role="alert" className="mt-3 rounded-2xl border border-[#B91C1C]/20 bg-[#FEF2F2] p-3.5 text-sm font-medium text-[#991B1B]">
            <p>{err}</p>
            {needsSignIn && (
              <button
                type="button"
                onClick={handleSignIn}
                disabled={signingIn}
                className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#14162B] px-4 text-sm font-bold text-white disabled:opacity-60"
              >
                {signingIn ? 'Opening Pi...' : 'Sign in with Pi'}
              </button>
            )}
          </div>
        )}

        {/* Thumb-zone single primary CTA naming exact Pi amount + quiet Cancel */}
        <div className="mt-6 flex flex-col gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={handleConfirm}
            className="inline-flex min-h-[52px] w-full items-center justify-center rounded-2xl bg-[#F05A3B] px-5 py-3.5 text-base font-extrabold text-white shadow-md transition hover:bg-[#D94527] disabled:opacity-60"
          >
            {submitting
              ? 'Preparing Pi Wallet...'
              : isFree
                ? 'Activate Free Room (0.00 Pi)'
                : 'Pay ' + price.total + ' Pi with Pi Wallet'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl text-sm font-semibold text-[#525870] hover:text-[#14162B]"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

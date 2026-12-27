import { useState } from 'react';
import { Check, Share2 } from 'lucide-react';
import {
  browserShareDeps,
  readPiInviteRewardsEligible,
  shareBannerCopy,
  shareLink,
  shareUrlFor,
  SHARE_COPIED_TOAST,
  SHARE_FAILED_TOAST,
} from '../utils/piShareBanner';

interface Props {
  onToast?: (kind: 'success' | 'error', text: string) => void;
  /** Override for tests/previews; defaults to the fail-closed build flag. */
  eligible?: boolean;
}

/**
 * Fail-closed "Share via Pi Browser" banner.
 * Shows the 1 Pi Invite Rewards line ONLY when VITE_PI_INVITE_REWARDS_ELIGIBLE === 'true'.
 */
export function PiShareBanner({ onToast, eligible }: Props) {
  const isEligible = typeof eligible === 'boolean' ? eligible : readPiInviteRewardsEligible();
  const copy = shareBannerCopy(isEligible);
  const [copied, setCopied] = useState(false);

  async function handleShare() {
    const url = shareUrlFor(typeof window !== 'undefined' ? window.location : undefined);
    const outcome = await shareLink(url, 'GatherRoom', browserShareDeps());
    if (outcome === 'copied') {
      setCopied(true);
      onToast?.('success', SHARE_COPIED_TOAST);
      window.setTimeout(() => setCopied(false), 2400);
    } else if (outcome === 'failed') {
      onToast?.('error', SHARE_FAILED_TOAST);
    }
  }

  return (
    <section
      data-testid="pi-share-banner"
      data-eligible={isEligible ? 'true' : 'false'}
      aria-labelledby="pi-share-banner-title"
      className="mx-auto flex w-full max-w-3xl flex-col items-center gap-4 rounded-3xl border border-[#14162B]/10 bg-white p-5 text-center shadow-xs sm:flex-row sm:justify-between sm:text-left"
    >
      <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
        <span
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#F05A3B]/10 text-[#F05A3B]"
          aria-hidden="true"
        >
          <Share2 className="h-5 w-5" />
        </span>
        <div>
          <h2 id="pi-share-banner-title" className="text-base font-extrabold text-[#14162B]">
            {copy.title}
          </h2>
          <p className="mt-1 text-sm text-[#525870]">{copy.body}</p>
          {copy.reward && (
            <p data-testid="pi-share-reward" className="mt-2 text-sm font-semibold text-[#065F46]">
              {copy.reward}
            </p>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={handleShare}
        data-testid="pi-share-button"
        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#14162B] px-6 text-sm font-extrabold text-white transition hover:bg-[#23274A]"
      >
        {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Share2 className="h-4 w-4" aria-hidden="true" />}
        {copied ? 'Copied' : copy.buttonLabel}
      </button>
    </section>
  );
}

export default PiShareBanner;

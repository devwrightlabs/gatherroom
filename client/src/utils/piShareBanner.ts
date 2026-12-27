/**
 * Fail-closed Pi share banner helpers (Vetter Dec 26 spec, verified Dec 23 Pi App Invite Rewards rules).
 *
 * PI_INVITE_REWARDS_ELIGIBLE is false unless VITE_PI_INVITE_REWARDS_ELIGIBLE is exactly "true".
 * Only flip it once GatherRoom is confirmed listed in Pi's Ecosystem directory with the 1 Pi badge.
 */

export const PI_INVITE_REWARDS_COPY =
  "Look for the 1 Pi Invite Rewards badge in Pi Browser's Share drawer, while rewards last";

export const SHARE_VIA_PI_BROWSER_TITLE = 'Share via Pi Browser';

export const SHARE_VIA_PI_BROWSER_BODY =
  'Invite friends and guests to GatherRoom. Tap Share to send this link from Pi Browser.';

export const SHARE_COPIED_TOAST = 'Room link copied to share in Pi Browser';

export const SHARE_FAILED_TOAST = 'Could not copy the link. Nothing was shared — please try again.';

/** Strictly fail-closed: anything other than the exact string "true" means not eligible. */
export function isPiInviteRewardsEligible(flag: unknown): boolean {
  return flag === 'true';
}

/** Reads the build-time flag; defaults to false when unset or running outside Vite. */
export function readPiInviteRewardsEligible(): boolean {
  try {
    const env = (import.meta as ImportMeta & { env?: Record<string, unknown> }).env;
    return isPiInviteRewardsEligible(env?.VITE_PI_INVITE_REWARDS_ELIGIBLE);
  } catch {
    return false;
  }
}

export interface ShareBannerCopy {
  title: string;
  body: string;
  /** Reward line, only present when the app is confirmed eligible. */
  reward: string | null;
  buttonLabel: string;
}

export function shareBannerCopy(eligible: boolean): ShareBannerCopy {
  return {
    title: SHARE_VIA_PI_BROWSER_TITLE,
    body: SHARE_VIA_PI_BROWSER_BODY,
    reward: eligible === true ? PI_INVITE_REWARDS_COPY : null,
    buttonLabel: 'Share',
  };
}

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

export interface ShareDeps {
  share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
  writeText?: (text: string) => Promise<void>;
}

/** 1-tap share: native share sheet when available, otherwise clipboard copy. */
export async function shareLink(url: string, title: string, deps: ShareDeps): Promise<ShareOutcome> {
  if (typeof deps.share === 'function') {
    try {
      await deps.share({ title, text: 'Join me on GatherRoom', url });
      return 'shared';
    } catch (e: any) {
      if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) return 'cancelled';
      // fall through to clipboard
    }
  }
  if (typeof deps.writeText === 'function') {
    try {
      await deps.writeText(url);
      return 'copied';
    } catch {
      return 'failed';
    }
  }
  return 'failed';
}

export function browserShareDeps(): ShareDeps {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { share?: ShareDeps['share'] }) : undefined;
  return {
    share: nav && typeof nav.share === 'function' ? nav.share.bind(nav) : undefined,
    writeText:
      nav && nav.clipboard && typeof nav.clipboard.writeText === 'function'
        ? (t: string) => nav.clipboard.writeText(t)
        : undefined,
  };
}

/** Link to share: the current room, pricing, or host link; otherwise the GatherRoom home link. */
export function shareUrlFor(location: { origin: string; pathname: string } | undefined): string {
  if (!location) return '';
  const m = /^\/room\/([A-Za-z0-9]+)/.exec(location.pathname || '');
  if (m) return location.origin + '/room/' + m[1];
  const path = location.pathname || '/';
  if (path === '/pricing' || path === '/host') return location.origin + path;
  return location.origin + '/';
}

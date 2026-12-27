import { useEffect, useState } from 'react';
import {
  EMPTY_GUEST_CARD,
  GUEST_CARD_LABELS,
  buildGuestCardLink,
  cleanGuestCard,
  guestCardFromHash,
  guestCardHasContent,
  type GuestInfoCard,
} from '../utils/cueClock';

export function GuestInfoCardView({ card, unverified = false }: { card: GuestInfoCard; unverified?: boolean }) {
  return (
    <section
      className="rounded-3xl border border-[#F05A3B]/25 bg-[#FFF5F2] p-5"
      aria-labelledby="guest-info-heading"
      data-testid="guest-info-card"
    >
      <p className="text-xs font-bold uppercase tracking-wider text-[#F05A3B]">For guests</p>
      <h2 id="guest-info-heading" className="mt-1 text-lg font-extrabold text-[#14162B]">
        Arrival &amp; Venue Card
      </h2>
      {unverified && (
        <p
          className="mt-2 inline-flex rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#92400E]"
          data-testid="guest-card-unverified"
        >
          Unverified · shared by link, not checked by GatherRoom
        </p>
      )}
      <p className="mt-1 text-xs text-[#525870]">
        {unverified
          ? 'These details came from a shared link. Anyone can make such a link, so confirm anything important with your host.'
          : 'The details guests usually text the host about: when to arrive, where to park, and what to wear.'}
      </p>
      <dl className="mt-3 space-y-2">
        {GUEST_CARD_LABELS.filter((row) => card[row.key]).map((row) => (
          <div key={row.key} className="rounded-2xl bg-white px-3 py-2">
            <dt className="text-xs font-bold uppercase tracking-wider text-[#525870]">{row.label}</dt>
            <dd className="text-sm font-semibold text-[#14162B] break-words">{card[row.key]}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function useGuestCardFromHash(): GuestInfoCard | null {
  const [card, setCard] = useState<GuestInfoCard | null>(() =>
    typeof window === 'undefined' ? null : guestCardFromHash(window.location.hash),
  );
  useEffect(() => {
    const onHash = () => setCard(guestCardFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return card;
}

interface EditorProps {
  roomCode: string;
  onToast: (kind: 'success' | 'error', text: string) => void;
}

export function GuestInfoCardEditor({ roomCode, onToast }: EditorProps) {
  const [card, setCard] = useState<GuestInfoCard>(EMPTY_GUEST_CARD);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    try {
      const raw = localStorage.getItem('gatherroom-guest-card-' + roomCode);
      if (raw) setCard(cleanGuestCard(JSON.parse(raw) as Partial<GuestInfoCard>));
    } catch {
      /* ignore */
    }
  }, [roomCode]);

  function update(key: keyof GuestInfoCard, value: string) {
    setCard((prev) => ({ ...prev, [key]: value }));
    setLink('');
  }

  function makeLink() {
    const clean = cleanGuestCard(card);
    if (!guestCardHasContent(clean)) {
      setError('Add at least one guest detail before creating the link.');
      setLink('');
      return;
    }
    setError('');
    setCard(clean);
    try {
      localStorage.setItem('gatherroom-guest-card-' + roomCode, JSON.stringify(clean));
    } catch {
      /* link still works */
    }
    setLink(buildGuestCardLink(window.location.origin, roomCode, clean));
    onToast('success', 'Guest info link ready. It carries the card in the link itself.');
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      onToast('success', 'Copied guest info link.');
    } catch {
      onToast('error', 'Copy failed. Select the link and copy it manually.');
    }
  }

  return (
    <section className="rounded-3xl border border-[#14162B]/10 bg-white p-5 shadow-xs" aria-labelledby="guest-card-editor-heading">
      <p className="text-xs font-bold uppercase tracking-wider text-[#F05A3B]">Fewer “where do we park?” texts</p>
      <h3 id="guest-card-editor-heading" className="mt-1 text-lg font-extrabold text-[#14162B]">
        Shareable Guest Info Card
      </h3>
      <p className="mt-1 text-xs leading-relaxed text-[#525870]">
        Put arrival time, parking, dress code, and accessibility notes in one link. Guests open it on the room page.
        Do not put passwords or door codes here — the details travel inside the link.
      </p>
      <div className="mt-3 space-y-2">
        {GUEST_CARD_LABELS.map((row) => (
          <div key={row.key}>
            <label htmlFor={'guest-card-' + row.key} className="block text-xs font-bold text-[#525870]">
              {row.label}
            </label>
            <input
              id={'guest-card-' + row.key}
              value={card[row.key]}
              onChange={(e) => update(row.key, e.target.value)}
              maxLength={160}
              className="mt-1 min-h-[48px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3 text-sm text-[#14162B]"
            />
          </div>
        ))}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs font-medium text-[#B91C1C]">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={makeLink}
        className="mt-3 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#14162B] px-4 text-sm font-bold text-white"
      >
        Create guest info link
      </button>
      {link && (
        <div className="mt-3 space-y-2">
          <label htmlFor="guest-card-link" className="sr-only">Guest info link</label>
          <input
            id="guest-card-link"
            readOnly
            value={link}
            className="min-h-[48px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3 text-xs text-[#14162B]"
          />
          <button
            type="button"
            onClick={() => void copyLink()}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#14162B]/15 px-4 text-sm font-bold text-[#14162B]"
          >
            Copy guest info link
          </button>
          <GuestInfoCardView card={cleanGuestCard(card)} />
        </div>
      )}
    </section>
  );
}

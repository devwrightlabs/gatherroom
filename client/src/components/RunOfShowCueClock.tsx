import { useEffect, useMemo, useState } from 'react';
import {
  buildCueClockLink,
  cueAnnouncement,
  cueClockFromHash,
  cueClockState,
  orderCuesForShow,
  sanitizeCue,
  type CueItem,
} from '../utils/cueClock';

interface Props {
  roomCode: string;
  schedule: CueItem[];
  /** True only for the host or a co-host (server includes the co-host token only for them). */
  canManage: boolean;
  onPin: (text: string) => void;
  onToast: (kind: 'success' | 'error', text: string) => void;
}

function storageKey(code: string) {
  return 'gatherroom-cues-' + code;
}

function cleanList(raw: unknown): CueItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((c, i) => sanitizeCue((c ?? {}) as Partial<CueItem>, i))
    .filter((c): c is CueItem => !!c)
    .slice(0, 24);
}

export function useSharedCueClock(): CueItem[] | null {
  const [shared, setShared] = useState<CueItem[] | null>(() =>
    typeof window === 'undefined' ? null : cueClockFromHash(window.location.hash),
  );
  useEffect(() => {
    const onHash = () => setShared(cueClockFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return shared;
}

export function RunOfShowCueClock({ roomCode, schedule, canManage, onPin, onToast }: Props) {
  const shared = useSharedCueClock();
  const [localCues, setLocalCues] = useState<CueItem[] | null>(null);
  const [nowMinutes, setNowMinutes] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });
  const [editing, setEditing] = useState(false);
  const [draftTime, setDraftTime] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [error, setError] = useState('');
  const [shareLink, setShareLink] = useState('');

  useEffect(() => {
    if (!canManage) return;
    try {
      const raw = localStorage.getItem(storageKey(roomCode));
      if (raw) {
        const clean = cleanList(JSON.parse(raw));
        if (clean.length) {
          setLocalCues(clean);
          return;
        }
      }
    } catch {
      /* fall back to shared link or room schedule */
    }
    setLocalCues(null);
  }, [roomCode, canManage]);

  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setNowMinutes(d.getHours() * 60 + d.getMinutes());
    };
    const id = window.setInterval(tick, 15000);
    return () => window.clearInterval(id);
  }, []);

  // Hosts and co-hosts see their own device edits first, then a shared link, then the room schedule.
  // Guests only see a shared link or the room schedule, never someone else's device edits.
  const source: 'device' | 'shared' | 'room' = canManage && localCues ? 'device' : shared ? 'shared' : 'room';
  const cues = source === 'device' ? (localCues as CueItem[]) : source === 'shared' ? (shared as CueItem[]) : schedule;
  const ordered = useMemo(() => orderCuesForShow(cues), [cues]);
  const state = useMemo(() => cueClockState(cues, nowMinutes), [cues, nowMinutes]);

  // Guests with nothing shared and no room schedule get no empty clock.
  if (!canManage && cues.length === 0) return null;

  function persist(next: CueItem[]) {
    if (!canManage) return;
    setLocalCues(next);
    setShareLink('');
    try {
      localStorage.setItem(storageKey(roomCode), JSON.stringify(next));
    } catch {
      onToast('error', 'Could not save cues on this device.');
    }
  }

  function addCue() {
    const cue = sanitizeCue({ timeLabel: draftTime, title: draftTitle, id: 'cue_' + Date.now() }, cues.length);
    if (!cue) {
      setError('Give the cue a title, like “Cake cutting”.');
      return;
    }
    setError('');
    persist([...cues, cue]);
    setDraftTime('');
    setDraftTitle('');
    onToast('success', 'Cue added. Share the cue clock so guests and your other devices see it.');
  }

  function useSharedOnThisDevice() {
    if (!canManage || !shared) return;
    persist(shared);
    onToast('success', 'Loaded the shared cue clock onto this device.');
  }

  function makeShareLink() {
    if (!canManage) return;
    if (cues.length === 0) {
      onToast('error', 'Add at least one cue before sharing the cue clock.');
      return;
    }
    const link = buildCueClockLink(window.location.origin, roomCode, cues, window.location.hash);
    setShareLink(link);
    onToast('success', 'Cue clock link ready. Guests who open it see this run of show.');
  }

  async function copyShareLink() {
    if (!shareLink) return;
    try {
      await navigator.clipboard.writeText(shareLink);
      onToast('success', 'Copied cue clock link.');
    } catch {
      onToast('error', 'Copy failed. Select the link and copy it manually.');
    }
  }

  const pinText = cueAnnouncement(state);

  return (
    <section
      className="rounded-3xl border border-[#14162B]/10 bg-white p-5 shadow-xs"
      aria-labelledby="cue-clock-heading"
      data-testid="cue-clock"
      data-cue-source={source}
    >
      <p className="text-xs font-bold uppercase tracking-wider text-[#F05A3B]">
        {canManage ? 'Host timing' : 'Run of show'}
      </p>
      <h3 id="cue-clock-heading" className="mt-1 text-lg font-extrabold text-[#14162B]">
        Now &amp; Next Cue Clock
      </h3>
      <p className="mt-1 text-xs leading-relaxed text-[#525870]">
        {canManage
          ? 'Hosts lose the room when speeches, cake, and trivia drift late. See what should be happening now, what is next, and pin that cue so the projector and guest phones follow.'
          : 'See what is happening now and what comes next, so you know when the speeches, cake, and games start.'}
      </p>
      {source === 'shared' && (
        <p
          className="mt-2 inline-flex rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#92400E]"
          data-testid="cue-clock-shared-label"
        >
          Shared link · not verified by GatherRoom
        </p>
      )}

      <div className="mt-4 rounded-2xl bg-[#14162B] p-4 text-white" aria-live="polite">
        <p className="text-base font-black">{state.headline}</p>
        <p className="mt-1 text-sm text-white/80">{state.detail}</p>
        {state.next && state.phase !== 'before' && (
          <p className="mt-2 text-sm font-bold text-[#FDBA74]">Next: {state.next.title} · {state.next.timeLabel}</p>
        )}
      </div>

      {ordered.length === 0 ? (
        <p className="mt-3 text-sm text-[#525870]">No cues yet. Add the first moment of the night.</p>
      ) : (
        <ol className="mt-3 space-y-2">
          {ordered.map((cue) => {
            const isNow = state.now?.id === cue.id;
            const isNext = state.next?.id === cue.id;
            return (
              <li
                key={cue.id}
                className={
                  'flex items-start gap-3 rounded-2xl p-3 ' +
                  (isNow ? 'bg-[#FFF5F2] ring-2 ring-[#F05A3B]/40' : 'bg-[#FAF8F5]')
                }
              >
                <span className="shrink-0 rounded-lg bg-[#14162B] px-2.5 py-1 text-xs font-extrabold text-white">
                  {cue.timeLabel || '—'}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-[#14162B] break-words">
                    {cue.title}
                    {isNow ? ' · Now' : isNext ? ' · Next' : ''}
                  </p>
                  {cue.note && <p className="text-xs text-[#525870] break-words">{cue.note}</p>}
                </div>
                {canManage && editing && (
                  <button
                    type="button"
                    onClick={() => persist(cues.filter((c) => c.id !== cue.id))}
                    aria-label={'Remove cue ' + cue.title}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#14162B]/15 px-3 text-xs font-bold text-[#991B1B]"
                  >
                    Remove
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {canManage && (
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            disabled={!pinText}
            onClick={() => onPin(pinText)}
            data-testid="cue-pin-button"
            className="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-xl bg-[#F05A3B] px-4 text-sm font-extrabold text-white disabled:opacity-50"
          >
            Pin Now &amp; Next to the room
          </button>
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            aria-pressed={editing}
            className="inline-flex min-h-[48px] flex-1 items-center justify-center rounded-xl border border-[#14162B]/15 px-4 text-sm font-bold text-[#14162B]"
          >
            {editing ? 'Done editing cues' : 'Edit cues'}
          </button>
        </div>
      )}

      {canManage && (
        <div className="mt-3 space-y-2">
          <button
            type="button"
            onClick={makeShareLink}
            data-testid="cue-share-button"
            className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#14162B] px-4 text-sm font-bold text-white"
          >
            Share cue clock with guests
          </button>
          {shared && source !== 'shared' && (
            <button
              type="button"
              onClick={useSharedOnThisDevice}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#14162B]/15 px-4 text-sm font-bold text-[#14162B]"
            >
              Use the shared cue clock on this device
            </button>
          )}
          {shareLink && (
            <div className="space-y-2">
              <label htmlFor="cue-clock-link" className="sr-only">Cue clock link</label>
              <input
                id="cue-clock-link"
                readOnly
                value={shareLink}
                className="min-h-[48px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3 text-xs text-[#14162B]"
              />
              <button
                type="button"
                onClick={() => void copyShareLink()}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#14162B]/15 px-4 text-sm font-bold text-[#14162B]"
              >
                Copy cue clock link
              </button>
              <p className="text-xs text-[#525870]">
                Send this link again after you change cues. Anyone with the link can read the cue list.
              </p>
            </div>
          )}
        </div>
      )}

      {canManage && editing && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[7rem_1fr_auto]">
          <label className="sr-only" htmlFor="cue-time">Cue time</label>
          <input
            id="cue-time"
            value={draftTime}
            onChange={(e) => setDraftTime(e.target.value)}
            placeholder="8:30 PM"
            className="min-h-[48px] rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3 text-sm"
          />
          <label className="sr-only" htmlFor="cue-title">Cue title</label>
          <input
            id="cue-title"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            placeholder="Cake cutting"
            className="min-h-[48px] rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3 text-sm"
          />
          <button
            type="button"
            onClick={addCue}
            className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[#14162B] px-4 text-sm font-bold text-white"
          >
            Add cue
          </button>
          {error && (
            <p role="alert" className="text-xs font-medium text-[#B91C1C] sm:col-span-3">
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              persist(schedule);
              onToast('success', 'Restored the room schedule on this device.');
            }}
            className="inline-flex min-h-[44px] items-center text-xs font-bold text-[#F05A3B] underline sm:col-span-3"
          >
            Reset to the room schedule
          </button>
        </div>
      )}
    </section>
  );
}

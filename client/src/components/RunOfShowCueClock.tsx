import { useEffect, useMemo, useState } from 'react';
import {
  cueAnnouncement,
  cueClockState,
  sanitizeCue,
  type CueItem,
} from '../utils/cueClock';

interface Props {
  roomCode: string;
  schedule: CueItem[];
  canPin: boolean;
  onPin: (text: string) => void;
  onToast: (kind: 'success' | 'error', text: string) => void;
}

function storageKey(code: string) {
  return 'gatherroom-cues-' + code;
}

export function RunOfShowCueClock({ roomCode, schedule, canPin, onPin, onToast }: Props) {
  const [cues, setCues] = useState<CueItem[]>(schedule);
  const [nowMinutes, setNowMinutes] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });
  const [editing, setEditing] = useState(false);
  const [draftTime, setDraftTime] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey(roomCode));
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CueItem>[];
        if (Array.isArray(parsed)) {
          const clean = parsed.map((c, i) => sanitizeCue(c, i)).filter((c): c is CueItem => !!c).slice(0, 24);
          if (clean.length) {
            setCues(clean);
            return;
          }
        }
      }
    } catch {
      /* fall back to room schedule */
    }
    setCues(schedule);
  }, [roomCode, schedule]);

  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setNowMinutes(d.getHours() * 60 + d.getMinutes());
    };
    const id = window.setInterval(tick, 15000);
    return () => window.clearInterval(id);
  }, []);

  const state = useMemo(() => cueClockState(cues, nowMinutes), [cues, nowMinutes]);

  function persist(next: CueItem[]) {
    setCues(next);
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
    onToast('success', 'Cue added to this device’s run of show.');
  }

  const pinText = cueAnnouncement(state);

  return (
    <section className="rounded-3xl border border-[#14162B]/10 bg-white p-5 shadow-xs" aria-labelledby="cue-clock-heading">
      <p className="text-xs font-bold uppercase tracking-wider text-[#F05A3B]">Host timing</p>
      <h3 id="cue-clock-heading" className="mt-1 text-lg font-extrabold text-[#14162B]">
        Now &amp; Next Cue Clock
      </h3>
      <p className="mt-1 text-xs leading-relaxed text-[#525870]">
        Hosts lose the room when speeches, cake, and trivia drift late. See what should be happening now, what is next,
        and pin that cue so the projector and guest phones follow.
      </p>

      <div className="mt-4 rounded-2xl bg-[#14162B] p-4 text-white" aria-live="polite">
        <p className="text-base font-black">{state.headline}</p>
        <p className="mt-1 text-sm text-white/80">{state.detail}</p>
        {state.next && state.phase !== 'before' && (
          <p className="mt-2 text-sm font-bold text-[#FDBA74]">Next: {state.next.title} · {state.next.timeLabel}</p>
        )}
      </div>

      {cues.length === 0 ? (
        <p className="mt-3 text-sm text-[#525870]">No cues yet. Add the first moment of the night.</p>
      ) : (
        <ol className="mt-3 space-y-2">
          {cues.map((cue) => {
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
                {editing && (
                  <button
                    type="button"
                    onClick={() => persist(cues.filter((c) => c.id !== cue.id))}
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

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          disabled={!canPin || !pinText}
          onClick={() => onPin(pinText)}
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
          {editing ? 'Done editing cues' : 'Edit cues on this device'}
        </button>
      </div>
      {!canPin && (
        <p className="mt-2 text-xs text-[#525870]">Only the host or a co-host can pin a cue to the room banner.</p>
      )}

      {editing && (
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

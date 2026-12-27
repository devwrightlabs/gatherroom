import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { guestNextStep } from '../utils/guestNextStep';
import type { CueItem } from '../utils/cueClock';

function minutesNow(): number {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

/** Guest problem: "I just walked in and don't know what is happening or how to join." */
export function GuestNextStepCard({ roomCode, schedule }: { roomCode: string; schedule: CueItem[] }) {
  const [now, setNow] = useState(minutesNow);
  const [clockFailed, setClockFailed] = useState(false);
  useEffect(() => {
    try {
      setNow(minutesNow());
    } catch {
      setClockFailed(true);
    }
    const id = window.setInterval(() => setNow(minutesNow()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const step = guestNextStep(roomCode, schedule, now);
  const primaryClass =
    'inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#F05A3B] px-4 text-sm font-extrabold text-white hover:bg-[#D94527] sm:w-auto';
  const secondaryClass =
    'inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#14162B]/15 bg-white px-4 text-sm font-bold text-[#14162B] hover:bg-[#14162B]/5 sm:w-auto';

  function actionNode(action: { id: string; label: string; href: string }, primary: boolean) {
    const cls = primary ? primaryClass : secondaryClass;
    if (action.href.startsWith('#')) {
      return (
        <a
          key={action.id}
          href={action.href}
          className={cls}
          onClick={(e) => {
            const el = document.getElementById(action.href.slice(1));
            if (el) {
              e.preventDefault();
              el.scrollIntoView({ behavior: 'smooth', block: 'start' });
              const input = el.querySelector<HTMLElement>('input[type="text"], button, label');
              input?.focus({ preventScroll: true });
            }
          }}
        >
          {action.label}
        </a>
      );
    }
    return (
      <Link key={action.id} to={action.href} className={cls}>
        {action.label}
      </Link>
    );
  }

  return (
    <section
      className="rounded-3xl border border-[#F05A3B]/20 bg-[#FFF5F2] p-5 shadow-xs"
      aria-labelledby="guest-next-step-heading"
      data-testid="guest-next-step"
    >
      <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#B23A22]">
        <Compass className="h-4 w-4" aria-hidden="true" />
        Not sure what to do right now?
      </p>
      <h3 id="guest-next-step-heading" className="mt-2 text-lg font-extrabold text-[#14162B]" aria-live="polite">
        {clockFailed ? 'Join in from your phone' : step.headline}
      </h3>
      <p className="mt-1 text-sm text-[#525870]">
        {clockFailed
          ? 'The event clock could not be read on this phone. You can still add a photo, join a game, or leave a wish.'
          : step.detail}
      </p>
      {!schedule || schedule.length === 0 ? (
        <p className="mt-2 text-xs text-[#525870]" role="status">
          No schedule posted yet. The host can add one, and your next step will show here.
        </p>
      ) : null}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {actionNode(step.primary, true)}
        {step.secondary.map((a) => actionNode(a, false))}
      </div>
    </section>
  );
}

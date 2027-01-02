import { useState } from 'react';
import { useWrites } from '../components/WriteFeedback';
import { Link, useNavigate } from 'react-router-dom';
import {
  Camera,
  Gift,
  QrCode,
  ShieldCheck,
  Sparkles,
  Trophy,
  Tv,
  Users,
  Vote,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { usePageMeta } from '../utils/api';
import { signInWithPi, type PiUser } from '../utils/piSdk';

interface Props {
  user: PiUser | null;
  onSignedIn: (user: PiUser) => void;
  onToast: (kind: 'success' | 'error', text: string) => void;
}

const PILLARS = [
  {
    icon: QrCode,
    title: 'One Zero-Download QR Room',
    desc: 'Create a 4-letter room code in seconds and download a print-ready QR Table-Tent PDF for every table.',
  },
  {
    icon: Tv,
    title: 'Live Big-Screen TV Mode',
    desc: 'Cinematic dark projector wall with Approval Mode ON by default, 1-tap Freeze/Hide panic button & floating emoji.',
  },
  {
    icon: Sparkles,
    title: '50+ Player Party Suite',
    desc: 'Live trivia, 1-box bulk deck paste, 5-fact "About Us" builder, polls, icebreakers, spin wheel & scavenger hunt.',
  },
  {
    icon: Camera,
    title: 'Guestbook & 1-Tap ZIP',
    desc: 'Selfie + 30s audio wishes, "Find My Photos" filter, next-morning highlight reel, and streaming HD ZIP export.',
  },
  {
    icon: Trophy,
    title: 'Recurring Trivia Leagues',
    desc: 'Multi-week bar, club, and church hall leaderboards with Pi Auth verified hosts and season podium cards.',
  },
  {
    icon: Gift,
    title: 'Non-Custodial Pi Passes',
    desc: 'Pi-only Event Passes powered by PegPay, plus a zero-custody direct Gift/Tip Jar straight to the host’s Pi Wallet.',
  },
];

export function HomePage({ user, onSignedIn }: Props) {
  usePageMeta('GatherRoom — Live Event OS for Photos, Big-Screen TV, Trivia & Keepsakes', {
    description:
      'One zero-download QR code turns any wedding, birthday, church event, bar, or meetup into a live shared room.',
  });

  const navigate = useNavigate();
  const [joinCode, setJoinCode] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const { action } = useWrites();

  async function handlePiSignIn() {
    setSigningIn(true);
    try {
      await action({
        key: 'signin',
        execute: signInWithPi,
        failure: 'Could not sign in with Pi',
        success: (res) => 'Signed in with Pi as @' + res.user.username,
        onSuccess: (res) => onSignedIn(res.user),
      });
    } finally {
      setSigningIn(false);
    }
  }

  function handleQuickJoin(e: React.FormEvent) {
    e.preventDefault();
    const clean = joinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean) {
      navigate('/room/DEMO26');
      return;
    }
    navigate('/room/' + clean);
  }

  return (
    <main id="main" className="mx-auto max-w-6xl px-4 py-8 sm:py-12">
      {/* Hero Section */}
      <section className="relative overflow-hidden rounded-3xl bg-[#14162B] px-6 py-10 text-white shadow-xl sm:px-10 sm:py-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-[#F05A3B]/25 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-20 -left-16 h-64 w-64 rounded-full bg-[#EAB308]/20 blur-3xl"
        />

        <div className="relative grid grid-cols-1 items-center gap-10 lg:grid-cols-[1.2fr_0.8fr]">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-bold text-[#FDE68A]">
              <Sparkles className="h-3.5 w-3.5 text-[#EAB308]" aria-hidden="true" />
              One QR Code • Zero App Downloads
            </div>

            <h1 className="mt-5 text-3xl font-black tracking-tight text-white sm:text-5xl sm:leading-[1.08]">
              Turn any event into a live shared room.
            </h1>

            <p className="mt-4 max-w-xl text-base leading-relaxed text-white/80">
              GatherRoom merges a moderated big-screen photo wall, 50+ player party trivia, live
              polls, door-prize spin wheel, and a keepsake guestbook into a single zero-download
              QR room for weddings, birthdays, churches, bars, and Pi meetups.
            </p>

            {/* Primary CTA row — SINGLE "Sign in with Pi" button on the page */}
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              {user ? (
                <Link
                  to="/host"
                  className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-[#F05A3B] px-6 py-3.5 text-base font-extrabold text-white shadow-lg transition hover:bg-[#D94527]"
                >
                  Open Host Command Deck (@{user.username})
                </Link>
              ) : (
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={handlePiSignIn}
                  className="inline-flex min-h-[52px] items-center justify-center gap-2.5 rounded-2xl bg-[#F05A3B] px-6 py-3.5 text-base font-extrabold text-white shadow-lg transition hover:bg-[#D94527] disabled:opacity-60"
                >
                  <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                  {signingIn ? 'Connecting Pi Wallet...' : 'Sign in with Pi'}
                </button>
              )}

              <Link
                to="/room/DEMO26"
                className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/10 px-6 py-3.5 text-base font-bold text-white transition hover:bg-white/15"
              >
                Explore Live Demo Room
              </Link>
            </div>

            {/* Room-code quick join */}
            <form onSubmit={handleQuickJoin} className="mt-6 flex max-w-md flex-col gap-2 sm:flex-row">
              <label htmlFor="quick-room-code" className="sr-only">
                Enter 4-letter room code
              </label>
              <input
                id="quick-room-code"
                type="text"
                maxLength={10}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="Room code (try DEMO26)"
                className="min-h-[48px] flex-1 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-bold tracking-wider text-white placeholder:font-normal placeholder:tracking-normal placeholder:text-white/55"
              />
              <button
                type="submit"
                className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[#EAB308] px-5 text-sm font-extrabold text-[#14162B] transition hover:bg-[#FACC15]"
              >
                Join Room
              </button>
            </form>
          </div>

          {/* Interactive Live Demo Preview Card */}
          <div className="rounded-3xl border border-white/15 bg-white/8 p-5 backdrop-blur-md">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <BrandMark size={32} />
                <div>
                  <p className="text-sm font-extrabold text-white">Maya &amp; Jordan Reception</p>
                  <p className="text-xs text-white/70">Room DEMO26 • Approval Mode ON</p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#10B981]/20 px-2.5 py-1 text-xs font-bold text-[#6EE7B7]">
                <span className="h-2 w-2 rounded-full bg-[#10B981]" />
                LIVE
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-white/10 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-white/70">
                  <Users className="h-4 w-4 text-[#EAB308]" aria-hidden="true" />
                  Checked-in Guests
                </div>
                <p className="mt-1 text-2xl font-black text-white">64</p>
              </div>
              <div className="rounded-2xl bg-white/10 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-white/70">
                  <Camera className="h-4 w-4 text-[#F05A3B]" aria-hidden="true" />
                  Approved Snaps
                </div>
                <p className="mt-1 text-2xl font-black text-white">128</p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Link
                to="/room/DEMO26/screen"
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-white px-3.5 py-2.5 text-xs font-extrabold text-[#14162B] transition hover:bg-[#FAF8F5]"
              >
                <Tv className="h-4 w-4 text-[#F05A3B]" aria-hidden="true" />
                Big-Screen TV
              </Link>
              <Link
                to="/room/DEMO26/play"
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#F05A3B] px-3.5 py-2.5 text-xs font-extrabold text-white transition hover:bg-[#D94527]"
              >
                <Vote className="h-4 w-4" aria-hidden="true" />
                Play Trivia &amp; Polls
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Feature Pillars Grid */}
      <section className="mt-12" aria-labelledby="pillars-heading">
        <div className="text-center">
          <h2 id="pillars-heading" className="text-2xl font-black tracking-tight text-[#14162B] sm:text-3xl">
            Everything your event needs — under one QR code
          </h2>
          <p className="mx-auto mt-2 max-w-2xl text-sm text-[#525870] sm:text-base">
            No more juggling separate photo apps, trivia logins, paper guestbooks, or projector
            slideshows. Guests scan once and follow every mode live.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PILLARS.map((item) => {
            const Icon = item.icon;
            return (
              <article
                key={item.title}
                className="rounded-2xl border border-[#14162B]/10 bg-white p-6 shadow-xs transition hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#F05A3B]/10 text-[#F05A3B]">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <h3 className="mt-4 text-base font-extrabold text-[#14162B]">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#525870]">{item.desc}</p>
              </article>
            );
          })}
        </div>
      </section>

      {/* Quick Action Strip */}
      <section className="mt-12 flex flex-col items-center justify-between gap-4 rounded-3xl border border-[#14162B]/10 bg-white p-6 text-center sm:flex-row sm:text-left">
        <div>
          <h2 className="text-xl font-extrabold text-[#14162B]">Ready for tonight’s event?</h2>
          <p className="mt-1 text-sm text-[#525870]">
            Start free for up to 15 guests — upgrade any room with a non-custodial Pi Event Pass.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/host"
            className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[#14162B] px-5 text-sm font-extrabold text-white transition hover:bg-[#23274A]"
          >
            Create Event Room
          </Link>
          <Link
            to="/pricing"
            className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-5 text-sm font-bold text-[#14162B] hover:bg-[#14162B]/5"
          >
            View Pi Event Passes
          </Link>
        </div>
      </section>
    </main>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Award,
  Camera,
  CheckCircle2,
  Compass,
  Download,
  MessageCircleQuestion,
  RotateCw,
  Sparkles,
  Timer,
  Trophy,
  Vote,
} from 'lucide-react';
import {
  apiJson,
  rememberCohostTokenFromUrl,
  triggerFileDownload,
  usePageMeta,
  type RoomData,
  type TriviaDeckItem,
} from '../utils/api';
import {
  buildAboutUsQuiz,
  generateSafeAutoName,
  parseBulkTriviaDeck,
  sanitizeGuestText,
  type AboutUsFact,
} from '../utils/triviaTools';
import { renderPodiumPngDataUrl } from '../utils/podiumCard';
import { canManageRoom, readDemoHostView, resolveRoomViewRole } from '../utils/roomRole';
import { EmptyStateCard, ErrorStateCard, LoadingSkeletonGrid } from '../components/StateViews';
import { useWrites } from '../components/WriteFeedback';
import { ScavengerStarterAction } from '../components/ScavengerStarterAction';
import { dataUrlToBytes } from '../utils/zipBuilder';

interface Props {
  onToast: (kind: 'success' | 'error', text: string) => void;
}

type SuiteTab = 'trivia' | 'polls' | 'icebreakers' | 'raffle' | 'scavenger';

const WHEEL_COLORS = ['#F05A3B', '#14162B', '#EAB308', '#10B981', '#6366F1', '#EC4899'];

export function PartySuitePage({ onToast }: Props) {
  const { write, action } = useWrites();
  const { code } = useParams();
  const navigate = useNavigate();
  const activeCode = (code || 'DEMO26').toUpperCase();

  usePageMeta('Interactive Party Suite — Room ' + activeCode + ' | GatherRoom');

  const [room, setRoom] = useState<RoomData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<SuiteTab>('trivia');

  // Trivia scores are attributed by a server-signed, HttpOnly guest session cookie
  // (gatherroom_guest). The browser no longer picks or sends its own session id.

  const [playerName, setPlayerName] = useState(() => generateSafeAutoName(4));
  const [qIdx, setQIdx] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(20);
  const [answered, setAnswered] = useState<number | null>(null);
  const questionVersion = useRef(0);

  // Bulk Paste Deck Importer
  const [bulkText, setBulkText] = useState(
    'What year was Pi Network launched? | 2019 | 2017 | 2021 | 2015\nWhich planet is known as the Red Planet? | Mars | Venus | Jupiter | Saturn'
  );
  const [bulkTitle, setBulkTitle] = useState('Crowd Bonus Round');

  // Custom "About Us" 5-fact builder
  const [aboutHost, setAboutHost] = useState('Maya & Jordan');
  const [facts, setFacts] = useState<AboutUsFact[]>([
    { topic: 'Favorite late-night snack', answer: 'Truffle Fries', decoy1: 'Ice Cream', decoy2: 'Nachos', decoy3: 'Ramen' },
    { topic: 'City where they got engaged', answer: 'Savannah', decoy1: 'Austin', decoy2: 'Seattle', decoy3: 'Miami' },
    { topic: 'Most-played road trip artist', answer: 'Fleetwood Mac', decoy1: 'Coldplay', decoy2: 'Daft Punk', decoy3: 'SZA' },
    { topic: 'Hidden talent', answer: 'Sourdough Baking', decoy1: 'Juggling', decoy2: 'Origami', decoy3: 'Salsa' },
    { topic: 'Dream retirement spot', answer: 'Amalfi Coast', decoy1: 'Aspen', decoy2: 'Banff', decoy3: 'Maui' },
  ]);

  // Poll creator
  const [newPollQ, setNewPollQ] = useState('');
  const [challengeTitle, setChallengeTitle] = useState('');
  const [challengePoints, setChallengePoints] = useState('100');
  const [savingChallenge, setSavingChallenge] = useState(false);
  const [newPollOpts, setNewPollOpts] = useState('80s Throwbacks, 2000s Pop, Afrobeats, Reggae');

  // Raffle spin wheel
  const [wheelAngle, setWheelAngle] = useState(0);
  const [spinning, setSpinning] = useState(false);

  const loadRoom = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiJson<{ room: RoomData }>('/api/rooms/' + activeCode);
      setRoom(res.room);
    } catch (e: any) {
      setError(String(e?.message || 'Could not load party suite'));
    } finally {
      setLoading(false);
    }
  }, [activeCode]);

  useEffect(() => {
    rememberCohostTokenFromUrl(activeCode);
  }, [activeCode]);

  useEffect(() => {
    loadRoom();
  }, [loadRoom]);

  const activeDeck = room?.triviaDecks[0] || null;
  const activeQuestion = activeDeck && activeDeck.questions.length > 0 ? activeDeck.questions[qIdx % activeDeck.questions.length] : null;
  const hasActiveQuestion = Boolean(activeQuestion);

  // Trivia round countdown timer: runs only while a question is available to answer.
  useEffect(() => {
    if (tab !== 'trivia' || answered !== null || !hasActiveQuestion) return;
    const id = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [tab, answered, qIdx, hasActiveQuestion]);
  const bulkPreview = useMemo(() => parseBulkTriviaDeck(bulkText), [bulkText]);
  const eligibleGuests = useMemo(() => (room ? room.guests.filter((g) => !g.isKicked) : []), [room]);

  // Deck import / quiz builder are host tools. Real rooms: only when the server returned the
  // co-host token (host or co-host link). Demo rooms: only in the opted-in demo host view.
  const canManageDecks = room
    ? canManageRoom(
        resolveRoomViewRole({
          code: room.code,
          hasCohostToken: Boolean(room.cohostToken),
          demoHostView: readDemoHostView(room.code),
        })
      )
    : false;

  async function submitTriviaAnswer(optionIdx: number) {
    if (!room || !activeQuestion || answered !== null) return;
    setAnswered(optionIdx);
    const version = questionVersion.current;
    const correct = optionIdx === activeQuestion.correctIndex;
    const earned = correct ? 500 + secondsLeft * 25 : 0;
    const cleanName = room.safeNamesOnly ? playerName : sanitizeGuestText(playerName, 'Friendly Guest');
    await write<{ triviaScores: RoomData['triviaScores'] }>({
      key: room.code + ':trivia:score:' + version,
      path: '/api/rooms/' + room.code + '/trivia/score',
      body: { playerName: cleanName, points: earned },
      expect: { triviaScores: 'array' },
      failure: 'Could not save your trivia answer',
      success: correct
        ? 'Saved your answer. Correct! +' + earned + ' pts!'
        : 'Saved your answer. Correct answer: ' + activeQuestion.options[activeQuestion.correctIndex],
      onSuccess: (res) => {
        setRoom((prev) => (prev ? { ...prev, triviaScores: res.triviaScores } : prev));
        if (questionVersion.current === version) setAnswered(optionIdx);
      },
      onFailure: () => {
        if (questionVersion.current === version) setAnswered(null);
      },
      onRetryStart: () => {
        if (questionVersion.current === version) setAnswered(optionIdx);
      },
    });
  }

  function nextQuestion() {
    questionVersion.current += 1;
    setQIdx((i) => i + 1);
    setAnswered(null);
    setSecondsLeft(20);
  }

  async function saveDeck(title: string, source: 'bulk_paste' | 'about_us', questions: TriviaDeckItem['questions'], failure: string, success: string) {
    if (!room) return;
    await write<{ triviaDecks: RoomData['triviaDecks'] }>({
      key: room.code + ':trivia:deck',
      path: '/api/rooms/' + room.code + '/trivia/deck',
      body: { title, source, questions },
      expect: { triviaDecks: 'array' },
      failure,
      success,
      onSuccess: (res) => {
        setRoom((prev) => (prev ? { ...prev, triviaDecks: res.triviaDecks } : prev));
        questionVersion.current += 1;
        setQIdx(0);
        setAnswered(null);
        setSecondsLeft(20);
      },
    });
  }

  async function addScavengerChallenges(mode: 'starter' | 'custom') {
    if (!room || !canManageDecks || savingChallenge) return;
    if (mode === 'custom') {
      const points = Number(challengePoints);
      if (!challengeTitle.trim() || !Number.isInteger(points) || points < 1 || points > 1000) {
        onToast('error', 'Enter a challenge and a whole number of points from 1 to 1000.');
        return;
      }
    }
    setSavingChallenge(true);
    try {
      await write<{ scavengerChallenges: RoomData['scavengerChallenges'] }>({
        key: room.code + ':scavenger:add:' + mode,
        path: '/api/rooms/' + room.code + '/scavenger',
        body:
          mode === 'starter'
            ? { mode: 'starter' }
            : { mode: 'custom', challenges: [{ title: challengeTitle.trim(), points: Number(challengePoints) }] },
        expect: { scavengerChallenges: 'array' },
        failure: 'Could not add scavenger challenges',
        success: mode === 'starter' ? 'Added starter scavenger challenges' : 'Added scavenger challenge',
        onRetryStart: () => setSavingChallenge(true),
        onSuccess: (res) => {
          setSavingChallenge(false);
          setRoom((prev) => (prev ? { ...prev, scavengerChallenges: res.scavengerChallenges } : prev));
          if (mode === 'custom') setChallengeTitle('');
        },
        onFailure: () => setSavingChallenge(false),
      });
    } finally {
      setSavingChallenge(false);
    }
  }

  async function saveBulkDeck() {
    if (!room || bulkPreview.questions.length === 0) {
      onToast('error', 'Add at least one valid "Question | Correct | Wrong 1 | Wrong 2" line.');
      return;
    }
    await saveDeck(
      bulkTitle.trim() || 'Bulk Imported Deck',
      'bulk_paste',
      bulkPreview.questions,
      'Could not import the trivia deck',
      'Imported ' + bulkPreview.questions.length + '-question trivia deck!'
    );
  }

  async function saveAboutUsDeck() {
    if (!room) return;
    const generated = buildAboutUsQuiz(aboutHost, facts);
    if (generated.length === 0) {
      onToast('error', 'Fill in at least one fun fact.');
      return;
    }
    await saveDeck(
      'About ' + aboutHost + ' (5-Fact Quiz)',
      'about_us',
      generated,
      'Could not generate the "About Us" quiz',
      'Generated ' + generated.length + '-question "About Us" quiz!'
    );
  }

  async function exportPodiumPng() {
    if (!room) return;
    await action({
      key: room.code + ':podium',
      failure: 'Could not download the podium winner card',
      success: 'Downloaded PNG Podium Winner Card!',
      execute: async () => {
        const joinUrl = window.location.origin + '/room/' + room.code;
        const dataUrl = await renderPodiumPngDataUrl(room.title, room.code, joinUrl, room.triviaScores.slice(0, 3));
        const { bytes, ext } = dataUrlToBytes(dataUrl);
        if (ext !== 'png') throw new Error('The podium image could not be created.');
        const copy = new Uint8Array(bytes.length);
        copy.set(bytes);
        triggerFileDownload(new Blob([copy.buffer], { type: 'image/png' }), 'GatherRoom-' + room.code + '-Podium.png');
      },
      onSuccess: () => {},
    });
  }

  async function votePoll(pollId: string, optionIndex: number) {
    if (!room) return;
    await write<{ polls: RoomData['polls'] }>({
      key: room.code + ':poll:' + pollId,
      path: '/api/rooms/' + room.code + '/polls',
      body: { pollId, optionIndex },
      expect: { polls: 'array' },
      failure: 'Could not count your vote',
      success: 'Vote counted!',
      onSuccess: (res) => setRoom((prev) => (prev ? { ...prev, polls: res.polls } : prev)),
    });
  }

  async function createPoll(e: React.FormEvent) {
    e.preventDefault();
    if (!room) return;
    const options = newPollOpts.split(',').map((s) => s.trim()).filter(Boolean);
    if (!newPollQ.trim() || options.length < 2) {
      onToast('error', 'Enter a question and at least 2 comma-separated options.');
      return;
    }
    await write<{ polls: RoomData['polls'] }>({
      key: room.code + ':poll:create',
      path: '/api/rooms/' + room.code + '/polls',
      body: { question: newPollQ.trim(), options },
      expect: { polls: 'array' },
      failure: 'Could not launch the audience poll',
      success: 'Launched live audience poll!',
      onSuccess: (res) => {
        setRoom((prev) => (prev ? { ...prev, polls: res.polls } : prev));
        setNewPollQ((current) => (current === newPollQ ? '' : current));
      },
    });
  }

  async function voteIcebreaker(icebreakerId: string, optionIndex: number) {
    if (!room) return;
    await write<{ icebreakers: RoomData['icebreakers'] }>({
      key: room.code + ':icebreaker:' + icebreakerId,
      path: '/api/rooms/' + room.code + '/icebreakers',
      body: { icebreakerId, optionIndex },
      expect: { icebreakers: 'array' },
      failure: 'Could not save your icebreaker vote',
      success: 'Voted on icebreaker!',
      onSuccess: (res) => setRoom((prev) => (prev ? { ...prev, icebreakers: res.icebreakers } : prev)),
    });
  }

  async function spinWheel() {
    if (!room || spinning || eligibleGuests.length === 0) return;
    setSpinning(true);
    const winnerIdx = Math.floor(Math.random() * eligibleGuests.length);
    const winner = eligibleGuests[winnerIdx];
    const sliceDeg = 360 / eligibleGuests.length;
    const previousAngle = wheelAngle;
    const target = wheelAngle + 1080 + (360 - winnerIdx * sliceDeg);
    setWheelAngle(target);

    setTimeout(() => {
      void write<{ raffleDraws: RoomData['raffleDraws'] }>({
        key: room.code + ':raffle',
        path: '/api/rooms/' + room.code + '/raffle',
        body: {
          winnerName: winner.displayName,
          prizeLabel: 'Door Prize Spin (Zero Entry Fee)',
        },
        expect: { raffleDraws: 'array' },
        failure: 'Could not save the raffle draw',
        success: 'Drew raffle winner. Wheel landed on ' + winner.displayName + '!',
        onRetryStart: () => setSpinning(true),
        onSuccess: (res) => {
          setRoom((prev) => (prev ? { ...prev, raffleDraws: res.raffleDraws } : prev));
          setWheelAngle(target);
          setSpinning(false);
        },
        onFailure: () => {
          setWheelAngle(previousAngle);
          setSpinning(false);
        },
      });
    }, 1500);
  }

  async function submitScavengerSnap(challengeId: string, challengeTitle: string) {
    if (!room) return;
    await write<{ room: RoomData }>({
      key: room.code + ':scavenger:' + challengeId,
      path: '/api/rooms/' + room.code + '/photos',
      body: {
        guestName: playerName,
        caption: 'Scavenger Hunt: ' + challengeTitle,
        challengeId,
        tableTag: 'Scavenger Hunt',
      },
      expect: { room: 'object' },
      failure: 'Could not submit your scavenger hunt snap',
      success: 'Submitted scavenger hunt snap for "' + challengeTitle + '"!',
      onSuccess: (res) => setRoom(res.room),
    });
  }

  return (
    <main id="main" className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex w-full min-w-0 flex-col items-start gap-2 md:w-auto md:flex-row md:items-center md:gap-4">
          <Link
            to={'/room/' + activeCode}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-[#14162B]/15 bg-white px-4 text-xs font-bold text-[#14162B] hover:bg-[#14162B]/5"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Room {activeCode}
          </Link>
          <div className="w-full min-w-0 md:w-auto">
            <h1 className="text-2xl font-black text-[#14162B]">Interactive Party Suite</h1>
            <p className="text-xs text-[#525870]">
              50+ Player Browser Play • Score saved to this device • Zero Wagering
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-2xl border border-[#14162B]/10 bg-white px-3 py-2">
          <span className="text-xs font-bold text-[#525870]">Playing as:</span>
          <input
            type="text"
            value={playerName}
            onChange={(e) => setPlayerName(e.target.value)}
            aria-label="Player display name"
            className="min-h-[44px] w-36 rounded-lg border border-[#14162B]/15 bg-[#FAF8F5] px-2.5 text-xs font-bold text-[#14162B]"
          />
        </div>
      </div>

      {/* Suite Mode Tabs */}
      <div role="tablist" aria-label="Party Suite Modes" className="flex flex-wrap gap-2">
        {(
          [
            { id: 'trivia', label: 'Live Trivia', icon: Trophy },
            { id: 'polls', label: 'Live Polls', icon: Vote },
            { id: 'icebreakers', label: 'Icebreakers', icon: MessageCircleQuestion },
            { id: 'raffle', label: 'Spin Wheel', icon: RotateCw },
            { id: 'scavenger', label: 'Scavenger Hunt', icon: Compass },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={
                'inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold transition ' +
                (active
                  ? 'bg-[#14162B] text-white shadow-xs'
                  : 'border border-[#14162B]/12 bg-white text-[#14162B] hover:bg-[#14162B]/5')
              }
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      {loading && <LoadingSkeletonGrid count={3} />}
      {!loading && error && <ErrorStateCard message={error} onRetry={loadRoom} />}

      {!loading && !error && room && tab === 'trivia' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
            {/* Live Trivia Card */}
            {!activeQuestion ? (
              <div className="min-w-0" data-testid="trivia-empty">
                {canManageDecks ? (
                  <EmptyStateCard
                    title="No trivia questions yet"
                    description="Add trivia questions to start a live round for your guests."
                    ctaLabel="Add trivia questions"
                    onCta={() => {
                      const input = document.getElementById('bulk-trivia-lines');
                      if (input) {
                        input.scrollIntoView({ block: 'center' });
                        input.focus({ preventScroll: true });
                      }
                    }}
                  />
                ) : (
                  <EmptyStateCard
                    title="No trivia questions yet"
                    description="The host hasn't added trivia questions yet."
                    ctaLabel="Back to room"
                    onCta={() => navigate('/room/' + room.code)}
                  />
                )}
              </div>
            ) : (
            <section className="min-w-0 rounded-3xl bg-[#14162B] p-6 text-white shadow-lg">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="max-w-full rounded-2xl bg-[#F05A3B] px-3 py-1 text-xs font-extrabold [overflow-wrap:anywhere]">
                  {activeDeck?.title || 'Live Trivia'}
                </span>
                {activeQuestion && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-bold text-[#FDE68A]">
                  <Timer className="h-4 w-4" aria-hidden="true" />
                  {secondsLeft}s left
                </span>
                )}
              </div>

              {activeQuestion && (
                <>
                  <h2 className="mt-5 text-xl font-black leading-snug [overflow-wrap:anywhere] sm:text-2xl">
                    {activeQuestion.prompt}
                  </h2>
                  <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {activeQuestion.options.map((opt, idx) => {
                      const isPicked = answered === idx;
                      const isCorrect = answered !== null && idx === activeQuestion.correctIndex;
                      return (
                        <button
                          key={opt + idx}
                          type="button"
                          disabled={answered !== null}
                          onClick={() => submitTriviaAnswer(idx)}
                          className={
                            'min-h-[52px] min-w-0 rounded-2xl [overflow-wrap:anywhere] border px-4 py-3 text-left text-sm font-bold transition ' +
                            (isCorrect
                              ? 'border-[#10B981] bg-[#10B981] text-white'
                              : isPicked
                                ? 'border-[#EF4444] bg-[#EF4444] text-white'
                                : 'border-white/15 bg-white/10 text-white hover:bg-white/20')
                          }
                        >
                          {String.fromCharCode(65 + idx)}. {opt}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-white/65">
                      Bragging rights only — zero wagering or entry fees
                    </span>
                    <button
                      type="button"
                      onClick={nextQuestion}
                      className="inline-flex min-h-[44px] items-center rounded-xl bg-[#EAB308] px-4 text-xs font-extrabold text-[#14162B] hover:bg-[#FACC15]"
                    >
                      Next Question
                    </button>
                  </div>
                </>
              )}
            </section>

            )}

            {/* Live Leaderboard + 1-Tap PNG Podium Card */}
            <section className="min-w-0 rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-extrabold text-[#14162B]">Live Leaderboard</h3>
                <button
                  type="button"
                  onClick={exportPodiumPng}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#14162B] px-3.5 text-xs font-bold text-white hover:bg-[#23274A]"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  PNG Podium Card
                </button>
              </div>
              <ol className="mt-4 space-y-2.5">
                {room.triviaScores.slice(0, 6).map((s, idx) => (
                  <li
                    key={s.sessionId ?? (s.playerName + '-' + idx)}
                    className="flex items-center justify-between gap-3 rounded-2xl bg-[#FAF8F5] px-4 py-3 text-sm"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span
                        className={
                          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-black ' +
                          (idx === 0
                            ? 'bg-[#EAB308] text-[#14162B]'
                            : idx === 1
                              ? 'bg-[#CBD5E1] text-[#14162B]'
                              : idx === 2
                                ? 'bg-[#F05A3B] text-white'
                                : 'bg-[#14162B]/10 text-[#14162B]')
                        }
                      >
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="font-bold text-[#14162B] [overflow-wrap:anywhere]">{s.playerName}</p>
                        <p className="text-xs text-[#525870] [overflow-wrap:anywhere]">{s.teamName}</p>
                      </div>
                    </div>
                    <span className="shrink-0 font-black text-[#14162B]">{s.score.toLocaleString()} pts</span>
                  </li>
                ))}
              </ol>
              {room.triviaScores.length === 0 && (
                <p className="mt-4 rounded-2xl bg-[#FAF8F5] p-4 text-sm text-[#525870]" data-testid="trivia-scores-empty">
                  No scores yet
                </p>
              )}
            </section>
          </div>

          {/* 1-Box Bulk Paste Importer + 5-Fact "About Us" Builder (host / co-host / demo host only) */}
          {canManageDecks && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2" data-testid="trivia-deck-tools">
            <section className="min-w-0 rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
              <h3 className="text-base font-extrabold text-[#14162B]">1-Box Bulk Paste Deck Importer</h3>
              <p className="mt-1 text-xs text-[#525870]">
                Paste one question per line: <code className="[overflow-wrap:anywhere]">Question | Correct | Wrong 1 | Wrong 2 | Wrong 3</code>
              </p>
              <input
                type="text"
                value={bulkTitle}
                onChange={(e) => setBulkTitle(e.target.value)}
                aria-label="Bulk deck title"
                className="mt-3 min-h-[44px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3.5 text-sm font-bold text-[#14162B]"
              />
              <textarea
                id="bulk-trivia-lines"
                rows={4}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                aria-label="Bulk trivia lines"
                className="mt-2 w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] p-3 text-xs font-mono text-[#14162B]"
              />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#065F46]">
                  Parsed {bulkPreview.questions.length} valid questions
                </span>
                <button
                  type="button"
                  onClick={saveBulkDeck}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#F05A3B] px-4 text-xs font-extrabold text-white hover:bg-[#D94527]"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  Load Deck Live
                </button>
              </div>
            </section>

            <section className="min-w-0 rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
              <h3 className="text-base font-extrabold text-[#14162B]">Custom “About Us” 5-Fact Quiz Builder</h3>
              <p className="mt-1 text-xs text-[#525870]">
                Enter 5 fun facts about the couple, birthday star, or team — generates a live quiz instantly.
              </p>
              <input
                type="text"
                value={aboutHost}
                onChange={(e) => setAboutHost(e.target.value)}
                aria-label="Who is this quiz about"
                placeholder="Who is this quiz about?"
                className="mt-3 min-h-[44px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3.5 text-sm font-bold text-[#14162B]"
              />
              <div className="mt-3 space-y-2">
                {facts.map((f, idx) => (
                  <div key={idx} className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={f.topic}
                      onChange={(e) =>
                        setFacts((prev) => prev.map((item, i) => (i === idx ? { ...item, topic: e.target.value } : item)))
                      }
                      aria-label={'Fun fact ' + (idx + 1) + ' prompt'}
                      placeholder={'Fact #' + (idx + 1) + ' topic'}
                      className="min-h-[44px] w-full min-w-0 rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3 text-xs text-[#14162B]"
                    />
                    <input
                      type="text"
                      value={f.answer}
                      onChange={(e) =>
                        setFacts((prev) => prev.map((item, i) => (i === idx ? { ...item, answer: e.target.value } : item)))
                      }
                      aria-label={'Fun fact ' + (idx + 1) + ' answer'}
                      placeholder="True answer"
                      className="min-h-[44px] w-full min-w-0 rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3 text-xs font-semibold text-[#14162B]"
                    />
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={saveAboutUsDeck}
                className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#14162B] px-4 text-xs font-extrabold text-white hover:bg-[#23274A]"
              >
                <Award className="h-4 w-4 text-[#EAB308]" aria-hidden="true" />
                Generate &amp; Launch 5-Question Quiz
              </button>
            </section>
          </div>
          )}
        </div>
      )}

      {/* Live Audience Polls */}
      {!loading && !error && room && tab === 'polls' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
          <div className="space-y-4">
            {room.polls.length === 0 && (
              <div data-testid="polls-empty">
                <EmptyStateCard
                  title="No live polls yet"
                  description="Launch the first audience poll and guests can vote live from their phones."
                  ctaLabel="Create a poll"
                  onCta={() => {
                    const input = document.getElementById('new-poll-question');
                    if (input) {
                      input.scrollIntoView({ block: 'center' });
                      input.focus({ preventScroll: true });
                    }
                  }}
                />
              </div>
            )}
            {room.polls.map((poll) => {
              const totalVotes = poll.votes.reduce((a, b) => a + b, 0);
              return (
                <section key={poll.id} className="rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
                  <h2 className="text-lg font-extrabold text-[#14162B] [overflow-wrap:anywhere]">{poll.question}</h2>
                  <p className="mt-1 text-xs text-[#525870]">{totalVotes} total votes • Tap an option to vote live</p>
                  <div className="mt-4 space-y-2.5">
                    {poll.options.map((opt, idx) => {
                      const count = poll.votes[idx] || 0;
                      const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                      return (
                        <button
                          key={opt + idx}
                          type="button"
                          onClick={() => votePoll(poll.id, idx)}
                          className="relative flex min-h-[48px] w-full items-center justify-between gap-2 overflow-hidden rounded-2xl border border-[#14162B]/12 bg-[#FAF8F5] px-4 text-left text-sm font-bold text-[#14162B] hover:border-[#F05A3B]"
                        >
                          <span
                            aria-hidden="true"
                            style={{ width: pct + '%' }}
                            className="absolute inset-y-0 left-0 bg-[#F05A3B]/15 transition-all"
                          />
                          <span className="relative z-10 min-w-0 py-2 [overflow-wrap:anywhere]">{opt}</span>
                          <span className="relative z-10 shrink-0 text-xs font-extrabold text-[#F05A3B]">
                            {pct}% ({count})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>

          <form onSubmit={createPoll} className="h-fit rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
            <h3 className="text-base font-extrabold text-[#14162B]">Launch a New Audience Poll</h3>
            <input
              id="new-poll-question"
              type="text"
              value={newPollQ}
              onChange={(e) => setNewPollQ(e.target.value)}
              placeholder="e.g. Which genre should the DJ play next?"
              aria-label="New poll question"
              className="mt-3 min-h-[44px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3.5 text-sm text-[#14162B]"
            />
            <input
              type="text"
              value={newPollOpts}
              onChange={(e) => setNewPollOpts(e.target.value)}
              placeholder="Comma-separated options"
              aria-label="New poll options"
              className="mt-2 min-h-[44px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3.5 text-sm text-[#14162B]"
            />
            <button
              type="submit"
              className="mt-4 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#F05A3B] text-sm font-extrabold text-white hover:bg-[#D94527]"
            >
              Post Live Poll
            </button>
          </form>
        </div>
      )}

      {/* Icebreakers */}
      {!loading && !error && room && tab === 'icebreakers' && (
        <>
        {room.icebreakers.length === 0 && (
          <div data-testid="icebreakers-empty">
            <EmptyStateCard
              title="No icebreakers yet"
              description="Icebreaker rounds like Most Likely To and Who Said It will show up here once they are added."
              ctaLabel="Play live trivia"
              onCta={() => setTab('trivia')}
            />
          </div>
        )}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {room.icebreakers.map((ice) => {
            const total = ice.votes.reduce((a, b) => a + b, 0);
            return (
              <section key={ice.id} className="rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
                <span className="rounded-full bg-[#EAB308]/20 px-3 py-1 text-xs font-extrabold uppercase text-[#854D0E]">
                  {ice.kind === 'who_said_it' ? 'Who Said It?' : 'Most Likely To'}
                </span>
                <h2 className="mt-3 text-lg font-extrabold text-[#14162B] [overflow-wrap:anywhere]">{ice.prompt}</h2>
                <div className="mt-4 space-y-2">
                  {ice.options.map((opt, idx) => {
                    const v = ice.votes[idx] || 0;
                    const pct = total > 0 ? Math.round((v / total) * 100) : 0;
                    return (
                      <button
                        key={opt + idx}
                        type="button"
                        onClick={() => voteIcebreaker(ice.id, idx)}
                        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-[#14162B]/12 bg-[#FAF8F5] px-4 text-sm font-bold text-[#14162B] hover:border-[#F05A3B]"
                      >
                        <span className="min-w-0 py-2 [overflow-wrap:anywhere]">{opt}</span>
                        <span className="shrink-0 text-xs font-extrabold text-[#525870]">{pct}%</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        </>
      )}

      {/* Live Raffle / Door-Prize Spin Wheel */}
      {!loading && !error && room && tab === 'raffle' && (
        <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-2">
          <section className="flex flex-col items-center rounded-3xl border border-[#14162B]/10 bg-white p-6 text-center shadow-xs">
            <span className="rounded-full bg-[#10B981]/15 px-3 py-1 text-xs font-bold text-[#065F46]">
              Free Door-Prize Spin • Zero Entry Fees or Wagering
            </span>
            <div className="relative mt-5 flex h-64 w-64 items-center justify-center">
              <div
                aria-hidden="true"
                className="absolute -top-2 z-10 h-0 w-0 border-x-[10px] border-t-[18px] border-x-transparent border-t-[#14162B]"
              />
              <svg
                viewBox="0 0 200 200"
                className="h-60 w-60 transition-transform duration-[1500ms] ease-out"
                style={{ transform: 'rotate(' + wheelAngle + 'deg)' }}
              >
                {eligibleGuests.map((g, idx) => {
                  const n = Math.max(1, eligibleGuests.length);
                  const startAngle = (idx * 360) / n - 90;
                  const endAngle = ((idx + 1) * 360) / n - 90;
                  const rad = (deg: number) => (deg * Math.PI) / 180;
                  const x1 = 100 + 94 * Math.cos(rad(startAngle));
                  const y1 = 100 + 94 * Math.sin(rad(startAngle));
                  const x2 = 100 + 94 * Math.cos(rad(endAngle));
                  const y2 = 100 + 94 * Math.sin(rad(endAngle));
                  const large = 360 / n > 180 ? 1 : 0;
                  const mid = (startAngle + endAngle) / 2;
                  const tx = 100 + 58 * Math.cos(rad(mid));
                  const ty = 100 + 58 * Math.sin(rad(mid));
                  return (
                    <g key={g.sessionId ?? (g.displayName + '-' + idx)}>
                      <path
                        d={'M100,100 L' + x1 + ',' + y1 + ' A94,94 0 ' + large + ',1 ' + x2 + ',' + y2 + ' Z'}
                        fill={WHEEL_COLORS[idx % WHEEL_COLORS.length]}
                        stroke="#FFFFFF"
                        strokeWidth="2"
                      />
                      <text
                        x={tx}
                        y={ty}
                        fill="#FFFFFF"
                        fontSize="8.5"
                        fontWeight="700"
                        textAnchor="middle"
                        dominantBaseline="middle"
                      >
                        {g.displayName.split(' ')[0]}
                      </text>
                    </g>
                  );
                })}
                <circle cx="100" cy="100" r="18" fill="#FAF8F5" stroke="#14162B" strokeWidth="4" />
              </svg>
            </div>
            <button
              type="button"
              disabled={spinning}
              onClick={spinWheel}
              className="mt-6 inline-flex min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-[#F05A3B] px-8 text-base font-extrabold text-white shadow-md hover:bg-[#D94527] disabled:opacity-60"
            >
              <RotateCw className={'h-5 w-5 ' + (spinning ? 'animate-spin' : '')} aria-hidden="true" />
              {spinning ? 'Spinning...' : 'Spin Door-Prize Wheel'}
            </button>
          </section>

          <section className="min-w-0 rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
            <h3 className="text-base font-extrabold text-[#14162B]">Recent Door-Prize Winners</h3>
            {room.raffleDraws.length === 0 && (
              <div className="mt-4" data-testid="raffle-empty">
                <EmptyStateCard
                  title="No raffle winners yet"
                  description={
                    eligibleGuests.length === 0
                      ? 'Winners appear here after the first door-prize spin. Guests join the wheel when they check in.'
                      : 'Winners appear here after the first door-prize spin.'
                  }
                  ctaLabel={eligibleGuests.length === 0 ? 'Open the room to share the join code' : 'Spin the door-prize wheel'}
                  onCta={() => {
                    if (eligibleGuests.length === 0) {
                      navigate('/room/' + room.code);
                      return;
                    }
                    spinWheel();
                  }}
                />
              </div>
            )}
            <ul className="mt-4 space-y-3">
              {room.raffleDraws.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 rounded-2xl bg-[#FAF8F5] px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-[#14162B] [overflow-wrap:anywhere]">{d.winnerName}</p>
                    <p className="text-xs text-[#525870] [overflow-wrap:anywhere]">{d.prizeLabel}</p>
                  </div>
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-[#10B981]" aria-hidden="true" />
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {/* QR Photo Scavenger Hunt */}
      {!loading && !error && room && tab === 'scavenger' && (
        <div className="space-y-6">
          {room.scavengerChallenges.length === 0 ? (
            <div data-testid="scavenger-empty">
              {canManageDecks ? (
                <EmptyStateCard
                  title="No scavenger challenges yet"
                  description="Add three labeled starter photo challenges, or write your own challenge below."
                  ctaLabel={savingChallenge ? 'Adding challenges...' : 'Add starter challenges'}
                  onCta={() => void addScavengerChallenges('starter')}
                />
              ) : (
                <EmptyStateCard
                  title="No scavenger challenges yet"
                  description="The host hasn't added challenges yet."
                  ctaLabel="Back to room"
                  onCta={() => navigate('/room/' + room.code)}
                />
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {room.scavengerChallenges.map((ch) => {
                const count = room.photos.filter((p) => p.challengeId === ch.id).length;
                return (
                  <article
                    key={ch.id}
                    className="flex min-w-0 flex-col justify-between rounded-3xl border border-[#14162B]/10 bg-white p-4 shadow-xs"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-full bg-[#EAB308]/20 px-4 py-1 text-xs font-extrabold text-[#854D0E]">
                          +{ch.points} pts
                        </span>
                        <span className="text-xs font-semibold text-[#525870]">{count} snaps submitted</span>
                      </div>
                      <h2 className="mt-4 text-base font-extrabold text-[#14162B] [overflow-wrap:anywhere]">{ch.title}</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => submitScavengerSnap(ch.id, ch.title)}
                      className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#14162B] px-4 text-sm font-extrabold text-white hover:bg-[#23274A]"
                    >
                      <Camera className="h-4 w-4 text-[#F05A3B]" aria-hidden="true" />
                      Submit Challenge Snap
                    </button>
                  </article>
                );
              })}
            </div>
          )}

          {canManageDecks && room.scavengerChallenges.length > 0 && (
            <ScavengerStarterAction
              challenges={room.scavengerChallenges}
              saving={savingChallenge}
              onAdd={() => void addScavengerChallenges('starter')}
            />
          )}

          {canManageDecks && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void addScavengerChallenges('custom');
              }}
              className="space-y-4 rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs"
              data-testid="scavenger-form"
            >
              <h2 className="text-base font-extrabold text-[#14162B]">Add a custom challenge</h2>
              <div className="flex flex-col gap-4 sm:flex-row">
                <label className="flex min-w-0 flex-1 flex-col gap-2 text-sm font-bold text-[#14162B]">
                  Challenge
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={challengeTitle}
                    onChange={(e) => setChallengeTitle(e.target.value)}
                    placeholder="e.g. Find someone wearing blue"
                    className="min-h-[44px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-4 text-sm font-normal"
                  />
                </label>
                <label className="flex flex-col gap-2 text-sm font-bold text-[#14162B] sm:w-32">
                  Points
                  <input
                    type="number"
                    required
                    min={1}
                    max={1000}
                    step={1}
                    value={challengePoints}
                    onChange={(e) => setChallengePoints(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-4 text-sm font-normal"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={savingChallenge}
                className="inline-flex min-h-[48px] min-w-[44px] w-full items-center justify-center rounded-xl bg-[#14162B] px-4 text-sm font-extrabold text-white hover:bg-[#23274A] disabled:opacity-60 sm:w-auto"
              >
                {savingChallenge ? 'Adding challenge...' : 'Add challenge'}
              </button>
            </form>
          )}
        </div>
      )}
    </main>
  );
}

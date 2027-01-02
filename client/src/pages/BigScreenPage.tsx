import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Megaphone,
  PauseCircle,
  PlayCircle,
  ShieldCheck,
} from 'lucide-react';
import { apiJson, rememberCohostTokenFromUrl, usePageMeta, type ReactionItem, type RoomData } from '../utils/api';
import { ErrorStateCard, LoadingSkeletonGrid } from '../components/StateViews';
import { useWrites } from '../components/WriteFeedback';
import { PUBLIC_ORIGIN } from '../utils/site';

const EMOJIS = ['🎉', '❤️', '🔥', '👏', '😂'];

export function BigScreenPage() {
  const { write } = useWrites();
  const { code } = useParams();
  const activeCode = (code || 'DEMO26').toUpperCase();

  usePageMeta('Big-Screen TV Mode — Room ' + activeCode + ' | GatherRoom');

  const [room, setRoom] = useState<RoomData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [slideIdx, setSlideIdx] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [qrUrl, setQrUrl] = useState('');
  const [floating, setFloating] = useState<{ id: string; emoji: string; left: number }[]>([]);

  const joinUrl =
    (typeof window !== 'undefined' ? window.location.origin : PUBLIC_ORIGIN) +
    '/room/' +
    activeCode;

  const loadRoom = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiJson<{ room: RoomData }>('/api/rooms/' + activeCode);
      setRoom(res.room);
    } catch (e: any) {
      setError(String(e?.message || 'Could not load projector room'));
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

  useEffect(() => {
    QRCode.toDataURL(joinUrl, { width: 128, margin: 1 })
      .then(setQrUrl)
      .catch(() => setQrUrl(''));
  }, [joinUrl]);

  const approvedPhotos = room
    ? room.approvalMode
      ? room.photos.filter((p) => p.status === 'approved')
      : room.photos.filter((p) => p.status !== 'hidden')
    : [];
  const pendingPhotos = room ? room.photos.filter((p) => p.status === 'pending') : [];
  const currentPhoto = approvedPhotos.length > 0 ? approvedPhotos[slideIdx % approvedPhotos.length] : null;

  async function toggleFreeze() {
    if (!room) return;
    const nextFrozen = !room.isFrozen;
    await write<{ room: RoomData }>({
      key: room.code + ':freeze',
      path: '/api/rooms/' + room.code + '/command',
      body: { isFrozen: nextFrozen },
      expect: { room: 'object' },
      failure: nextFrozen ? 'Could not freeze the screen' : 'Could not resume the screen',
      success: (res) => (res.room.isFrozen ? 'Screen frozen!' : 'Screen resumed!'),
      onSuccess: (res) => setRoom(res.room),
    });
  }

  async function sendReaction(emoji: string) {
    if (!room) return;
    await write<{ reaction: ReactionItem }>({
      key: room.code + ':reaction:' + emoji,
      path: '/api/rooms/' + room.code + '/reactions',
      body: { emoji, guestName: 'Big Screen' },
      expect: { reaction: 'object' },
      failure: 'Could not send your reaction',
      success: 'Sent your reaction!',
      onSuccess: () => {
        const id = 'fl_' + Date.now() + Math.random();
        setFloating((prev) => [...prev.slice(-10), { id, emoji, left: 15 + Math.random() * 70 }]);
        setTimeout(() => {
          setFloating((prev) => prev.filter((x) => x.id !== id));
        }, 2600);
      },
    });
  }

  async function moderate(photoId: string, status: 'approved' | 'hidden') {
    if (!room) return;
    await write<{ room: RoomData }>({
      key: room.code + ':moderate:' + photoId,
      path: '/api/rooms/' + room.code + '/photos/' + photoId + '/moderate',
      body: { status },
      expect: { room: 'object' },
      failure: status === 'approved' ? 'Could not approve the photo' : 'Could not hide the photo',
      success: status === 'approved' ? 'Photo approved live!' : 'Photo hidden.',
      onSuccess: (res) => setRoom(res.room),
    });
  }

  return (
    <main id="main" className="min-h-[82vh] bg-[#0B0D18] px-4 py-6 text-white">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              to={'/room/' + activeCode}
              aria-label="Back to Command Deck"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-white/15 bg-white/10 px-3.5 text-xs font-bold text-white hover:bg-white/15"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back
            </Link>
            <div>
              <h1 className="text-lg font-black text-white sm:text-xl">
                {room ? room.title : 'Big-Screen TV Mode'}
              </h1>
              <p className="text-xs text-white/65">
                Room {activeCode} • Moderated Live Projector Wall
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawerOpen((v) => !v)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3.5 text-xs font-bold text-white hover:bg-white/15"
            >
              <ShieldCheck className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
              Queue ({pendingPhotos.length})
            </button>
            <button
              type="button"
              onClick={toggleFreeze}
              className={
                'inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-extrabold text-white ' +
                (room?.isFrozen ? 'bg-[#10B981] hover:bg-[#059669]' : 'bg-[#DC2626] hover:bg-[#B91C1C]')
              }
            >
              {room?.isFrozen ? (
                <>
                  <PlayCircle className="h-4 w-4" aria-hidden="true" />
                  Resume Screen
                </>
              ) : (
                <>
                  <PauseCircle className="h-4 w-4" aria-hidden="true" />
                  Freeze / Hide
                </>
              )}
            </button>
          </div>
        </div>

        {/* Pinned Host Announcement Banner */}
        {room?.announcement && (
          <div className="flex items-center gap-3 rounded-2xl border border-[#EAB308]/35 bg-[#EAB308]/12 px-4 py-3 text-sm font-bold text-[#FEF08A]">
            <Megaphone className="h-5 w-5 shrink-0 text-[#EAB308]" aria-hidden="true" />
            <span>{room.announcement}</span>
          </div>
        )}

        {loading && <LoadingSkeletonGrid count={2} />}
        {!loading && error && <ErrorStateCard message={error} onRetry={loadRoom} />}

        {!loading && !error && room && (
          <div className="relative overflow-hidden rounded-3xl border border-white/12 bg-[#14162B] shadow-2xl">
            {/* Floating Emoji Reactions */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
              {floating.map((f) => (
                <span
                  key={f.id}
                  style={{ left: f.left + '%' }}
                  className="animate-float-up absolute bottom-8 text-4xl"
                >
                  {f.emoji}
                </span>
              ))}
            </div>

            {/* Main Stage */}
            {room.isFrozen ? (
              <div className="flex min-h-[380px] flex-col items-center justify-center p-8 text-center">
                <PauseCircle className="h-14 w-14 text-[#F05A3B]" aria-hidden="true" />
                <h2 className="mt-4 text-2xl font-black text-white">Screen Paused by Host</h2>
                <p className="mt-2 max-w-md text-sm text-white/70">
                  Live photos and submissions are temporarily paused. Tap Resume Screen when ready.
                </p>
              </div>
            ) : currentPhoto ? (
              <div className="flex flex-col">
                {/* Photo stage: the caption lives in its own bar BELOW the photo so it can
                    never overlap text baked into the image (e.g. DEMO26 "First Dance Lights"). */}
                <div className="relative bg-[#0B0D18]">
                  <img
                    src={currentPhoto.dataUrl}
                    alt={currentPhoto.caption}
                    data-testid="bigscreen-photo"
                    className="h-[300px] w-full object-contain sm:h-[460px]"
                  />
                </div>
                <div
                  data-testid="bigscreen-caption-bar"
                  className="border-t border-white/10 bg-[#0F1120] p-4 sm:p-6"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 [overflow-wrap:anywhere]" data-testid="bigscreen-caption">
                      <span className="inline-block rounded-full bg-[#10B981]/25 px-3 py-1 text-xs font-bold text-[#6EE7B7]">
                        Approved • {currentPhoto.tableTag || 'Main Hall'}
                      </span>
                      <h2 className="mt-2 text-xl font-black text-white sm:text-2xl">
                        {currentPhoto.caption}
                      </h2>
                      <p className="text-sm text-white/75">Shared by {currentPhoto.guestName}</p>
                    </div>

                    {/* QR Corner Badge */}
                    {qrUrl && (
                      <div className="flex items-center gap-3 self-start rounded-2xl bg-white p-2.5 text-[#14162B] shadow-lg sm:self-auto">
                        <img src={qrUrl} alt={'Scan to join room ' + room.code} className="h-16 w-16 rounded-lg" />
                        <div className="pr-2 text-left">
                          <p className="text-xs font-bold text-[#525870]">Scan to Join</p>
                          <p className="text-base font-black tracking-wider">{room.code}</p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex min-h-[380px] flex-col items-center justify-center p-8 text-center">
                <h2 className="text-xl font-bold text-white">Waiting for Approved Photos</h2>
                <p className="mt-2 text-sm text-white/70">
                  Approve a guest snap from the queue to display it on the big screen.
                </p>
              </div>
            )}

            {/* Projector Controls + Live Emoji Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#0F1120] px-4 py-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Previous slide"
                  onClick={() =>
                    setSlideIdx((i) => (approvedPhotos.length ? (i - 1 + approvedPhotos.length) % approvedPhotos.length : 0))
                  }
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20"
                >
                  <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                </button>
                <span className="text-xs font-bold text-white/75">
                  {approvedPhotos.length ? (slideIdx % approvedPhotos.length) + 1 : 0} / {approvedPhotos.length}
                </span>
                <button
                  type="button"
                  aria-label="Next slide"
                  onClick={() =>
                    setSlideIdx((i) => (approvedPhotos.length ? (i + 1) % approvedPhotos.length : 0))
                  }
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20"
                >
                  <ChevronRight className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5" aria-label="Live emoji reactions">
                {EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => sendReaction(em)}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-white/10 text-lg transition hover:scale-110 hover:bg-white/20"
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Quick Approval Drawer */}
        {drawerOpen && room && (
          <section className="rounded-3xl border border-white/15 bg-[#14162B] p-5">
            <h3 className="text-base font-extrabold text-white">Quick Approval Queue ({pendingPhotos.length})</h3>
            {pendingPhotos.length === 0 ? (
              <p className="mt-2 text-sm text-white/70">All caught up — no pending photos right now.</p>
            ) : (
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {pendingPhotos.map((ph) => (
                  <div key={ph.id} className="overflow-hidden rounded-2xl border border-white/15 bg-[#0B0D18]">
                    <img src={ph.dataUrl} alt={ph.caption} className="h-36 w-full object-cover" />
                    <div className="p-3">
                      <p className="text-sm font-bold text-white [overflow-wrap:anywhere]">{ph.caption}</p>
                      <p className="text-xs text-white/65 [overflow-wrap:anywhere]">{ph.guestName}</p>
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          onClick={() => moderate(ph.id, 'approved')}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-xl bg-[#10B981] text-xs font-extrabold text-white"
                        >
                          <Check className="h-4 w-4" aria-hidden="true" />
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => moderate(ph.id, 'hidden')}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-xl bg-white/10 text-xs font-bold text-white"
                        >
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                          Hide
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}

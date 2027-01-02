import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  BookHeart,
  Calendar,
  Camera,
  Check,
  Copy,
  Download,
  EyeOff,
  Flame,
  PauseCircle,
  PlayCircle,
  QrCode,
  Shield,
  Sparkles,
  Tv,
  Upload,
  UserX,
  Vote,
} from 'lucide-react';
import {
  apiJson,
  buildScheduleIcs,
  rememberCohostTokenFromUrl,
  triggerFileDownload,
  usePageMeta,
  type RoomData,
} from '../utils/api';
import { buildQrTableTentPdf } from '../utils/pdfTableTent';
import { RunOfShowCueClock } from '../components/RunOfShowCueClock';
import { GuestNextStepCard } from '../components/GuestNextStepCard';
import {
  canManageRoom,
  isDemoRoomCode,
  readDemoHostView,
  resolveRoomViewRole,
  writeDemoHostView,
} from '../utils/roomRole';
import { GuestInfoCardEditor, GuestInfoCardView, useGuestCardFromHash } from '../components/GuestInfoCard';
import { compressPhotoFile } from '../utils/imageCompress';
import { generateSafeAutoName, sanitizeGuestText } from '../utils/triviaTools';
import { EmptyStateCard, ErrorStateCard, LoadingSkeletonGrid } from '../components/StateViews';
import { useWrites } from '../components/WriteFeedback';
import { PUBLIC_ORIGIN } from '../utils/site';
import { HostTipJarCard } from '../components/HostTipJarCard';
import { PiShareBanner } from '../components/PiShareBanner';
import { signInWithPi, type PiUser } from '../utils/piSdk';

interface Props {
  user: PiUser | null;
  onSignedIn: (user: PiUser) => void;
  onToast: (kind: 'success' | 'error', text: string) => void;
}

const EVENT_TYPES = [
  { id: 'wedding', label: 'Wedding' },
  { id: 'birthday', label: 'Birthday' },
  { id: 'church', label: 'Church Event' },
  { id: 'bar_trivia', label: 'Bar Trivia' },
  { id: 'pi_meetup', label: 'Pi Meetup' },
  { id: 'custom', label: 'Custom' },
];

const ROOM_MODES = [
  { id: 'photos', label: 'Photo Wall' },
  { id: 'slideshow', label: 'Live Slideshow' },
  { id: 'trivia', label: 'Trivia' },
  { id: 'polls', label: 'Polls' },
  { id: 'raffle', label: 'Raffle Wheel' },
];

export function HostRoomPage({ user, onSignedIn, onToast }: Props) {
  const { code } = useParams();
  const navigate = useNavigate();
  const activeCode = (code || 'DEMO26').toUpperCase();

  usePageMeta(
    code
      ? 'Room ' + activeCode + ' — Host Command Deck | GatherRoom'
      : 'Host & Create Event Room | GatherRoom'
  );

  const [room, setRoom] = useState<RoomData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [qrUrl, setQrUrl] = useState<string>('');

  // Create new room form state
  const [newTitle, setNewTitle] = useState('');
  const [newEventType, setNewEventType] = useState('wedding');
  const [newHostName, setNewHostName] = useState('');
  const [newApproval, setNewApproval] = useState(true);
  const [newSafeNames, setNewSafeNames] = useState(true);
  const [newStarterContent, setNewStarterContent] = useState(false);
  const [creating, setCreating] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const { write, action } = useWrites();
  const [signInError, setSignInError] = useState<string | null>(null);

  // Guest photo upload form state
  const [caption, setCaption] = useState('');
  const [tableTag, setTableTag] = useState('Table 4');
  const [guestName, setGuestName] = useState(() => generateSafeAutoName(1));
  const [uploading, setUploading] = useState(false);
  const [announcementInput, setAnnouncementInput] = useState('');
  const guestCard = useGuestCardFromHash();
  const [demoHostView, setDemoHostView] = useState(() => readDemoHostView(activeCode));

  useEffect(() => {
    setDemoHostView(readDemoHostView(activeCode));
  }, [activeCode]);

  function switchDemoView(on: boolean) {
    writeDemoHostView(activeCode, on);
    setDemoHostView(on);
    onToast('success', on ? 'Demo host view on. Try the host controls.' : 'Back to the guest view.');
    void loadRoom();
  }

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
      setAnnouncementInput(res.room.announcement);
    } catch (e: any) {
      setError(String(e?.message || 'Could not load room'));
    } finally {
      setLoading(false);
    }
  }, [activeCode]);

  useEffect(() => {
    rememberCohostTokenFromUrl(activeCode);
    loadRoom();
  }, [loadRoom, activeCode]);

  async function handleSignIn() {
    setSigningIn(true);
    setSignInError(null);
    try {
      await action({
        key: 'signin',
        execute: signInWithPi,
        failure: 'Could not sign in with Pi',
        success: (res) => 'Signed in with Pi as @' + res.user.username,
        onRetryStart: () => setSigningIn(true),
        onSuccess: (res) => {
          setSigningIn(false);
          setSignInError(null);
          onSignedIn(res.user);
          void loadRoom();
        },
        onFailure: (err) => {
          setSigningIn(false);
          setSignInError(err.message || 'Pi sign-in did not complete. Please try again.');
        },
      });
    } finally {
      setSigningIn(false);
    }
  }

  useEffect(() => {
    QRCode.toDataURL(joinUrl, { width: 220, margin: 1 })
      .then(setQrUrl)
      .catch(() => setQrUrl(''));
  }, [joinUrl]);

  async function handleCreateRoom(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) {
      onToast('error', 'Enter an event title to create your room.');
      return;
    }
    setCreating(true);
    try {
      await write<{ room: RoomData }>({
        key: 'rooms:create',
        path: '/api/rooms',
        body: {
          title: newTitle.trim(),
          eventType: newEventType,
          hostName: newHostName.trim() || 'event_host',
          approvalMode: newApproval,
          safeNamesOnly: newSafeNames,
          starterContent: newStarterContent,
        },
        expect: { room: 'object' },
        failure: 'Could not create your room',
        success: (res) => 'Created Room ' + res.room.code + '!',
        onRetryStart: () => setCreating(true),
        onSuccess: (res) => {
          setCreating(false);
          setNewTitle('');
          navigate('/room/' + res.room.code);
        },
        onFailure: () => setCreating(false),
      });
    } finally {
      setCreating(false);
    }
  }

  async function sendCommand(patch: Record<string, unknown>, toastMsg: string) {
    if (!room) return;
    await write<{ room: RoomData }>({
      key: room.code + ':command:' + Object.keys(patch).sort().join(',') + (typeof patch.kickSessionId === 'string' ? ':' + patch.kickSessionId : ''),
      path: '/api/rooms/' + room.code + '/command',
      body: patch,
      expect: { room: 'object' },
      failure: 'Could not update the room',
      success: toastMsg,
      onSuccess: (res) => setRoom(res.room),
    });
  }

  async function handlePhotoUpload(file?: File) {
    if (!room) return;
    if (file && isDemoRoomCode(room.code)) {
      onToast('error', 'Private photo uploads are disabled in public demo rooms. Use Sample Snap to test the wall.');
      return;
    }
    const cleanName = room.safeNamesOnly
      ? generateSafeAutoName(Date.now())
      : sanitizeGuestText(guestName, 'Friendly Guest');
    const cleanCaption = sanitizeGuestText(caption || 'Live moment from ' + tableTag, 'Live moment');
    let compressedDataUrl: string | undefined;
    setUploading(true);
    try {
      await write<{ room: RoomData }>({
        key: room.code + ':photos:create',
        path: '/api/rooms/' + room.code + '/photos',
        prepareBody: async () => {
          if (file && compressedDataUrl === undefined) {
            const compressed = await compressPhotoFile(file);
            compressedDataUrl = compressed.fullDataUrl;
          }
          return {
            guestName: cleanName,
            caption: cleanCaption,
            tableTag,
            dataUrl: compressedDataUrl,
          };
        },
        dedupeKey: file ? undefined : JSON.stringify({ caption, guestName, tableTag, sample: true }),
        expect: { room: 'object' },
        failure: 'Could not upload the photo',
        success: room.approvalMode ? 'Uploaded photo to Host Approval Queue!' : 'Posted photo live to wall!',
        onRetryStart: () => setUploading(true),
        onSuccess: (res) => {
          setUploading(false);
          setRoom(res.room);
          setCaption((current) => (current === caption ? '' : current));
        },
        onFailure: () => setUploading(false),
      });
    } finally {
      setUploading(false);
    }
  }

  async function moderatePhoto(photoId: string, status: 'approved' | 'hidden') {
    if (!room) return;
    await write<{ room: RoomData }>({
      key: room.code + ':moderate:' + photoId,
      path: '/api/rooms/' + room.code + '/photos/' + photoId + '/moderate',
      body: { status },
      expect: { room: 'object' },
      failure: status === 'approved' ? 'Could not approve the photo' : 'Could not hide the photo',
      success: status === 'approved' ? 'Approved photo for projector!' : 'Hid photo from wall.',
      onSuccess: (res) => setRoom(res.room),
    });
  }

  function handleDownloadTableTentPdf() {
    if (!room) return;
    const pdfBytes = buildQrTableTentPdf({
      roomTitle: room.title,
      roomCode: room.code,
      joinUrl,
      tableNumber: tableTag,
    });
    const copy = new Uint8Array(pdfBytes.length);
    copy.set(pdfBytes);
    triggerFileDownload(
      new Blob([copy.buffer], { type: 'application/pdf' }),
      'GatherRoom-' + room.code + '-TableTent.pdf'
    );
    onToast('success', 'Downloaded Printable QR Table-Tent PDF!');
  }

  function handleExportScheduleIcs() {
    if (!room) return;
    const ics = buildScheduleIcs(room.title, room.schedule);
    triggerFileDownload(
      new Blob([ics], { type: 'text/calendar;charset=utf-8' }),
      'GatherRoom-' + room.code + '-Schedule.ics'
    );
    onToast('success', 'Exported event schedule (.ics)');
  }

  async function copyLink(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      onToast('success', 'Copied ' + label + '!');
    } catch {
      onToast('success', label + ': ' + text);
    }
  }

  const pendingPhotos = room ? room.photos.filter((p) => p.status === 'pending') : [];
  const approvedPhotos = room ? room.photos.filter((p) => p.status === 'approved') : [];
  const activeGuests = room ? room.guests.filter((g) => !g.isKicked) : [];
  const viewRole = room
    ? resolveRoomViewRole({ code: room.code, hasCohostToken: Boolean(room.cohostToken), demoHostView })
    : 'guest';
  const canManage = canManageRoom(viewRole);
  const isDemoRoom = room ? isDemoRoomCode(room.code) : false;

  return (
    <main id="main" className="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:py-8">
      {/* Create New Event Room Card */}
      {!code && (
        <section className="rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-2xl font-black text-[#14162B]">Create a Zero-Download Event Room</h1>
              <p className="mt-1 text-sm text-[#525870]">
                Get your 4-letter code, scannable QR, and printable Table-Tent PDF in 10 seconds.
              </p>
            </div>
            <span className="rounded-full bg-[#10B981]/15 px-3 py-1 text-xs font-bold text-[#065F46]">
              Free up to 15 guests
            </span>
          </div>

          {!user ? (
            <div className="mt-5 rounded-2xl border border-[#14162B]/10 bg-[#FAF8F5] p-5 text-center sm:text-left">
              <h2 className="text-base font-extrabold text-[#14162B]">Sign in with Pi to create your room</h2>
              <p className="mt-1 text-sm text-[#525870]">
                Your room is tied to your verified Pi account so only you and co-hosts you invite can
                moderate photos, switch modes, or run the raffle. Guests never need to sign in.
              </p>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={handleSignIn}
                  disabled={signingIn}
                  className="inline-flex min-h-[52px] items-center justify-center rounded-2xl bg-[#F05A3B] px-6 text-base font-extrabold text-white shadow-md transition hover:bg-[#D94527] disabled:opacity-60"
                >
                  {signingIn ? 'Opening Pi...' : 'Sign in with Pi'}
                </button>
                <Link
                  to="/room/DEMO26"
                  className="inline-flex min-h-[48px] items-center justify-center rounded-2xl border border-[#14162B]/15 px-5 text-sm font-bold text-[#14162B] hover:bg-white"
                >
                  Preview the DEMO26 room
                </Link>
              </div>
              {signInError && (
                <p role="alert" className="mt-3 text-sm font-medium text-[#B91C1C]">
                  {signInError}
                </p>
              )}
            </div>
          ) : (
          <form onSubmit={handleCreateRoom} className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="event-title" className="block text-xs font-bold uppercase tracking-wider text-[#525870]">
                Event Title
              </label>
              <input
                id="event-title"
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Elena’s 30th Birthday Bash or Friday Bar Trivia"
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-4 text-sm text-[#14162B]"
              />
            </div>

            <div>
              <label htmlFor="event-type" className="block text-xs font-bold uppercase tracking-wider text-[#525870]">
                Event Type
              </label>
              <select
                id="event-type"
                value={newEventType}
                onChange={(e) => setNewEventType(e.target.value)}
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-4 text-sm font-semibold text-[#14162B]"
              >
                {EVENT_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="host-name" className="block text-xs font-bold uppercase tracking-wider text-[#525870]">
                Host Name / Pi Handle
              </label>
              <input
                id="host-name"
                type="text"
                value={newHostName}
                onChange={(e) => setNewHostName(e.target.value)}
                placeholder="@your_pi_username"
                className="mt-1.5 min-h-[48px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-4 text-sm text-[#14162B]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-semibold text-[#14162B]">
                <input
                  type="checkbox"
                  checked={newApproval}
                  onChange={(e) => setNewApproval(e.target.checked)}
                  className="h-5 w-5 accent-[#F05A3B]"
                />
                Approval Mode ON (Recommended for projectors)
              </label>
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-semibold text-[#14162B]">
                <input
                  type="checkbox"
                  checked={newSafeNames}
                  onChange={(e) => setNewSafeNames(e.target.checked)}
                  className="h-5 w-5 accent-[#F05A3B]"
                />
                Venue / Kid-Safe Auto-Names
              </label>
              <label className="flex min-h-[44px] w-full cursor-pointer items-start gap-2 text-sm font-semibold text-[#14162B]">
                <input
                  type="checkbox"
                  checked={newStarterContent}
                  onChange={(e) => setNewStarterContent(e.target.checked)}
                  aria-describedby="starter-content-help"
                  data-testid="starter-content-opt-in"
                  className="mt-0.5 h-5 w-5 shrink-0 accent-[#F05A3B]"
                />
                <span>
                  Add optional starter content (sample trivia, poll, icebreaker and scavenger challenges)
                  <span id="starter-content-help" className="mt-1 block text-xs font-normal text-[#525870]">
                    Off by default. Your room starts empty, and starter items are labeled &quot;Starter&quot; so guests
                    know they are samples you can replace.
                  </span>
                </span>
              </label>
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={creating}
                className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#F05A3B] px-6 text-base font-extrabold text-white shadow-md transition hover:bg-[#D94527] sm:w-auto"
              >
                <Sparkles className="h-5 w-5" aria-hidden="true" />
                {creating ? 'Creating Room...' : 'Create Event Room & QR Code'}
              </button>
            </div>
          </form>
          )}
        </section>
      )}

      {loading && <LoadingSkeletonGrid count={3} />}
      {!loading && error && <ErrorStateCard message={error} onRetry={loadRoom} />}

      {!loading && !error && room && (
        <>
          {guestCard && <GuestInfoCardView card={guestCard} unverified />}

          {isDemoRoom && (
            <section
              className="rounded-3xl border border-[#14162B]/10 bg-white p-5 shadow-xs"
              aria-labelledby="demo-view-heading"
              data-testid="demo-view-switch"
            >
              <p className="text-xs font-bold uppercase tracking-wider text-[#B23A22]">Demo room {room.code}</p>
              <h2 id="demo-view-heading" className="mt-1 text-lg font-extrabold text-[#14162B]">
                {canManage ? 'You are trying the demo host view' : 'See this event the way a guest sees it'}
              </h2>
              <p className="mt-1 text-sm text-[#525870]">
                {canManage
                  ? 'Host controls are on for this demo only. Nothing here touches a real event, and no co-host link is shared.'
                  : 'Guests should not land on host controls. You are in the guest view. Switch to the demo host view to try moderating.'}
              </p>
              <button
                type="button"
                onClick={() => switchDemoView(!canManage)}
                aria-pressed={canManage}
                data-testid="demo-view-toggle"
                className={
                  'mt-3 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl px-4 text-sm font-extrabold sm:w-auto ' +
                  (canManage
                    ? 'border border-[#14162B]/15 bg-[#FAF8F5] text-[#14162B] hover:bg-[#14162B]/5'
                    : 'bg-[#14162B] text-white hover:bg-[#23274A]')
                }
              >
                {canManage ? 'Back to guest view' : 'Try the demo host view'}
              </button>
            </section>
          )}

          {!canManage && <GuestNextStepCard roomCode={room.code} schedule={room.schedule} />}

          {/* Room Header + Quick Navigation */}
          <section className="rounded-3xl bg-[#14162B] p-6 text-white shadow-lg">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#F05A3B] px-3 py-1 text-xs font-extrabold tracking-wider text-white">
                    ROOM {room.code}
                  </span>
                  <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-bold text-white">
                    Mode: {room.activeMode.toUpperCase()}
                  </span>
                  {room.isFrozen && (
                    <span className="rounded-full bg-[#EF4444] px-3 py-1 text-xs font-extrabold text-white">
                      PROJECTOR FROZEN
                    </span>
                  )}
                </div>
                <h2 className="mt-3 text-2xl font-black sm:text-3xl">{room.title}</h2>
                <p className="mt-1 text-sm text-white/75">
                  Hosted by {room.hostPiHandle} • {activeGuests.length} guests checked in •{' '}
                  {approvedPhotos.length} approved photos
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Link
                  to={'/room/' + room.code + '/screen'}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-extrabold text-[#14162B] hover:bg-[#FAF8F5]"
                >
                  <Tv className="h-4 w-4 text-[#F05A3B]" aria-hidden="true" />
                  Big-Screen TV
                </Link>
                <Link
                  to={'/room/' + room.code + '/play'}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#F05A3B] px-4 text-sm font-extrabold text-white hover:bg-[#D94527]"
                >
                  <Vote className="h-4 w-4" aria-hidden="true" />
                  Party Suite
                </Link>
                <Link
                  to={'/room/' + room.code + '/keepsakes'}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-bold text-white hover:bg-white/15"
                >
                  <BookHeart className="h-4 w-4 text-[#EAB308]" aria-hidden="true" />
                  Keepsakes
                </Link>
              </div>
            </div>
          </section>

          {/* Host Command Deck + QR Table-Tent Studio (host and demo host view only) */}
          {canManage && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.25fr_0.75fr]" data-testid="host-command-deck">
            {/* Host Command Deck */}
            <section className="rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-extrabold text-[#14162B]">Host Command Deck</h3>
                <button
                  type="button"
                  onClick={() =>
                    sendCommand(
                      { isFrozen: !room.isFrozen },
                      room.isFrozen ? 'Unfroze projector & resumed uploads!' : 'FROZEN projector & paused submissions!'
                    )
                  }
                  className={
                    'inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-extrabold transition ' +
                    (room.isFrozen
                      ? 'bg-[#10B981] text-white hover:bg-[#059669]'
                      : 'bg-[#DC2626] text-white hover:bg-[#B91C1C]')
                  }
                >
                  {room.isFrozen ? (
                    <>
                      <PlayCircle className="h-4 w-4" aria-hidden="true" />
                      Resume Screen
                    </>
                  ) : (
                    <>
                      <PauseCircle className="h-4 w-4" aria-hidden="true" />
                      Freeze / Hide Panic
                    </>
                  )}
                </button>
              </div>

              {/* Mode Switcher */}
              <div className="mt-4">
                <p className="text-xs font-bold uppercase tracking-wider text-[#525870]">
                  Switch Live Room Mode (All Guest Phones Follow)
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {ROOM_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => sendCommand({ activeMode: m.id }, 'Switched room to ' + m.label + '!')}
                      className={
                        'inline-flex min-h-[44px] items-center rounded-xl px-4 text-sm font-bold transition ' +
                        (room.activeMode === m.id
                          ? 'bg-[#14162B] text-white'
                          : 'border border-[#14162B]/15 bg-[#FAF8F5] text-[#14162B] hover:bg-[#14162B]/5')
                      }
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Safety Toggles */}
              <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() =>
                    sendCommand(
                      { approvalMode: !room.approvalMode },
                      !room.approvalMode ? 'Approval Mode turned ON' : 'Approval Mode turned OFF'
                    )
                  }
                  className="flex min-h-[48px] items-center justify-between rounded-2xl border border-[#14162B]/12 bg-[#FAF8F5] px-4 py-3 text-left text-sm font-bold text-[#14162B]"
                >
                  <span className="flex items-center gap-2">
                    <Shield className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
                    Approval Mode
                  </span>
                  <span className={room.approvalMode ? 'text-[#065F46]' : 'text-[#525870]'}>
                    {room.approvalMode ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    sendCommand(
                      { safeNamesOnly: !room.safeNamesOnly },
                      !room.safeNamesOnly ? 'Kid/Venue-Safe Auto-Names ON' : 'Custom Guest Names Enabled'
                    )
                  }
                  className="flex min-h-[48px] items-center justify-between rounded-2xl border border-[#14162B]/12 bg-[#FAF8F5] px-4 py-3 text-left text-sm font-bold text-[#14162B]"
                >
                  <span>Safe Auto-Names</span>
                  <span className={room.safeNamesOnly ? 'text-[#065F46]' : 'text-[#525870]'}>
                    {room.safeNamesOnly ? 'ON' : 'OFF'}
                  </span>
                </button>
              </div>

              {/* Pinned Announcement */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendCommand({ announcement: announcementInput }, 'Updated pinned host announcement!');
                }}
                className="mt-5 flex flex-col gap-2 sm:flex-row"
              >
                <label htmlFor="host-announcement" className="sr-only">
                  Pinned host announcement
                </label>
                <input
                  id="host-announcement"
                  type="text"
                  value={announcementInput}
                  onChange={(e) => setAnnouncementInput(e.target.value)}
                  placeholder="Pin an announcement to the projector & guest phones..."
                  className="min-h-[48px] flex-1 rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-4 text-sm text-[#14162B]"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[#14162B] px-5 text-sm font-bold text-white hover:bg-[#23274A]"
                >
                  Pin Banner
                </button>
              </form>

              {/* Co-Host Link & 1-Tap Kick */}
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#14162B]/10 pt-4">
                {room.cohostToken && !isDemoRoom && (
                <button
                  type="button"
                  onClick={() =>
                    copyLink(joinUrl + '?cohost=' + room.cohostToken, 'Co-Host Moderation Link')
                  }
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#14162B]/15 px-3.5 text-xs font-bold text-[#14162B] hover:bg-[#14162B]/5"
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  Copy Co-Host Link
                </button>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {activeGuests.filter((g) => Boolean(g.sessionId)).slice(0, 3).map((g) => (
                    <button
                      key={g.sessionId}
                      type="button"
                      onClick={() =>
                        g.sessionId && sendCommand({ kickSessionId: g.sessionId }, 'Removed ' + g.displayName + ' from room.')
                      }
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#FAF8F5] px-3 text-xs font-semibold text-[#525870] hover:bg-[#FEE2E2] hover:text-[#991B1B]"
                    >
                      <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                      Kick {g.displayName}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* QR Code + Printable Table-Tent PDF Card */}
            <section className="flex flex-col items-center rounded-3xl border border-[#14162B]/10 bg-white p-6 text-center shadow-xs">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#F05A3B]/10 px-3 py-1 text-xs font-bold text-[#F05A3B]">
                <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                One QR for Everything
              </div>
              <div className="mt-4 rounded-2xl border border-[#14162B]/10 bg-[#FAF8F5] p-3">
                {qrUrl ? (
                  <img src={qrUrl} alt={'QR code for room ' + room.code} className="h-44 w-44 rounded-xl" />
                ) : (
                  <div className="skeleton-shimmer h-44 w-44 rounded-xl" />
                )}
              </div>
              <p className="mt-3 text-lg font-black tracking-widest text-[#14162B]">{room.code}</p>
              <p className="mt-1 text-xs text-[#525870]">Works in Safari, Chrome &amp; Pi Browser</p>

              <div className="mt-4 flex w-full flex-col gap-2">
                <button
                  type="button"
                  onClick={handleDownloadTableTentPdf}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#F05A3B] px-4 text-sm font-extrabold text-white transition hover:bg-[#D94527]"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  Download Printable QR Table-Tent PDF
                </button>
                <button
                  type="button"
                  onClick={() => copyLink(joinUrl, 'Guest Room Link')}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-4 text-sm font-bold text-[#14162B] hover:bg-[#14162B]/5"
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  Copy Guest Link
                </button>
              </div>
            </section>
          </div>
          )}

          {/* Photo Upload + Host Approval Queue */}
          <section id="guest-photo-upload" className="scroll-mt-4 rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-extrabold text-[#14162B]">
                  {canManage ? 'Live Photo Wall & Moderation Queue' : 'Live Photo Wall'}
                </h3>
                <p className="text-xs text-[#525870]">
                  Photos-only Sprint 1 • Auto-compressed &le;2560px JPEG • 25 photos/guest/hr limit
                </p>
              </div>
              {canManage && (
                <span className="rounded-full bg-[#EAB308]/15 px-3 py-1 text-xs font-bold text-[#854D0E]">
                  {pendingPhotos.length} Pending Approval
                </span>
              )}
            </div>

            {/* Demo privacy notice */}
            {isDemoRoom && (
              <p
                className="mt-4 rounded-2xl border border-[#14162B]/10 bg-[#FAF8F5] px-4 py-3 text-sm text-[#525870]"
                data-testid="demo-upload-notice"
              >
                Public demo room — private photo uploads are disabled so personal photos are never shared here. Use{' '}
                <strong className="font-bold text-[#14162B]">Sample Snap</strong> to test the photo wall, or create your own private room.
              </p>
            )}

            {/* Guest Upload Bar */}
            <div className="mt-4 grid grid-cols-1 gap-3 rounded-2xl bg-[#FAF8F5] p-4 sm:grid-cols-4">
              <input
                type="text"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                disabled={room.safeNamesOnly}
                aria-label="Guest display name"
                placeholder="Your name"
                className="min-h-[44px] rounded-xl border border-[#14162B]/15 bg-white px-3 text-sm text-[#14162B] disabled:opacity-70"
              />
              <input
                type="text"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                aria-label="Photo caption"
                placeholder="Caption your moment..."
                className="min-h-[44px] rounded-xl border border-[#14162B]/15 bg-white px-3 text-sm text-[#14162B] sm:col-span-2"
              />
              <div className="flex gap-2">
                {!isDemoRoom && (
                  <label className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#14162B] px-3 text-xs font-extrabold text-white hover:bg-[#23274A]">
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    <span>{uploading ? 'Uploading...' : 'Upload Photo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handlePhotoUpload(f);
                      }}
                    />
                  </label>
                )}
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => handlePhotoUpload()}
                  className={
                    'inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#F05A3B] px-3 text-xs font-extrabold text-white hover:bg-[#D94527]' +
                    (isDemoRoom ? ' flex-1' : '')
                  }
                >
                  {isDemoRoom ? (uploading ? 'Posting...' : 'Sample Snap') : 'Quick Snap'}
                </button>
              </div>
            </div>

            {/* Pending Approval Queue */}
            {canManage && pendingPhotos.length > 0 && (
              <div className="mt-5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#B45309]">
                  Waiting for Host Approval (Hidden from Big-Screen TV until approved)
                </p>
                <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {pendingPhotos.map((ph) => (
                    <div key={ph.id} className="min-w-0 overflow-hidden rounded-2xl border border-[#EAB308]/40 bg-[#FFFBEB]">
                      <img src={ph.dataUrl} alt={ph.caption} className="h-44 w-full object-cover" />
                      <div className="p-3.5">
                        <p className="text-sm font-bold text-[#14162B] [overflow-wrap:anywhere]">{ph.caption}</p>
                        <p className="text-xs text-[#525870] [overflow-wrap:anywhere]">{ph.guestName} • {ph.tableTag || 'Main Hall'}</p>
                        <div className="mt-3 flex gap-2">
                          <button
                            type="button"
                            onClick={() => moderatePhoto(ph.id, 'approved')}
                            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#10B981] text-xs font-extrabold text-white hover:bg-[#059669]"
                          >
                            <Check className="h-4 w-4" aria-hidden="true" />
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => moderatePhoto(ph.id, 'hidden')}
                            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#14162B]/15 bg-white text-xs font-bold text-[#14162B]"
                          >
                            <EyeOff className="h-4 w-4" aria-hidden="true" />
                            Hide
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Approved Live Photo Wall */}
            <div className="mt-6">
              <p className="text-xs font-bold uppercase tracking-wider text-[#065F46]">
                Approved Live Photos ({approvedPhotos.length})
              </p>
              {approvedPhotos.length === 0 ? (
                <div className="mt-3">
                  <EmptyStateCard
                    title="No approved photos yet"
                    description="Upload the first snap or approve a guest photo above to light up the room."
                    ctaLabel="Post First Quick Snap"
                    onCta={() => handlePhotoUpload()}
                  />
                </div>
              ) : (
                <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {approvedPhotos.map((ph) => (
                    <article key={ph.id} className="min-w-0 overflow-hidden rounded-2xl border border-[#14162B]/10 bg-white">
                      <img src={ph.dataUrl} alt={ph.caption} className="h-48 w-full object-cover" />
                      <div className="flex items-center justify-between gap-2 p-3.5">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold text-[#14162B] [overflow-wrap:anywhere]">{ph.caption}</p>
                          <p className="text-xs text-[#525870] [overflow-wrap:anywhere]">{ph.guestName} • {ph.tableTag || 'Main Hall'}</p>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#F05A3B]/10 px-2.5 py-1 text-xs font-bold text-[#F05A3B]">
                          <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                          {ph.hearts}
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>

          <RunOfShowCueClock
            roomCode={room.code}
            schedule={room.schedule}
            canManage={canManage}
            onPin={(text) => void sendCommand({ announcement: text }, 'Pinned Now & Next to the room banner!')}
            onToast={onToast}
          />
          {canManage && <GuestInfoCardEditor roomCode={room.code} onToast={onToast} />}

          {/* Schedule (.ics) + Zero-Custody Host Gift / Tip Jar */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-3xl border border-[#14162B]/10 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Calendar className="h-5 w-5 text-[#F05A3B]" aria-hidden="true" />
                  <h3 className="text-base font-extrabold text-[#14162B]">Live Event Schedule</h3>
                </div>
                <button
                  type="button"
                  onClick={handleExportScheduleIcs}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3.5 text-xs font-bold text-[#14162B] hover:bg-[#14162B]/5"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  Add to Calendar (.ics)
                </button>
              </div>
              {room.schedule.length === 0 && (
                <p className="mt-4 rounded-2xl bg-[#FAF8F5] p-4 text-sm text-[#525870]" data-testid="schedule-empty">
                  No schedule posted yet. Guests will see each item here once the host adds one.
                </p>
              )}
              <ol className="mt-4 space-y-3">
                {room.schedule.map((item) => (
                  <li key={item.id} className="flex items-start gap-3 rounded-2xl bg-[#FAF8F5] p-3.5">
                    <span className="shrink-0 rounded-lg bg-[#14162B] px-2.5 py-1 text-xs font-extrabold text-white">
                      {item.timeLabel}
                    </span>
                    <div>
                      <p className="text-sm font-bold text-[#14162B]">{item.title}</p>
                      <p className="text-xs text-[#525870]">{item.note}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            <HostTipJarCard
              roomCode={room.code}
              canManage={canManage}
              hostPiHandle={room.hostPiHandle}
              receipts={room.tipReceipts}
              onUpdated={(tipReceipts) => setRoom((prev) => (prev ? { ...prev, tipReceipts } : prev))}
            />
          </div>

          {/* Viral Guest Thank-You Footer Banner */}
          <section className="flex flex-col items-center justify-between gap-3 rounded-2xl border border-[#F05A3B]/20 bg-[#FFF5F2] px-5 py-4 text-center sm:flex-row sm:text-left">
            <div className="flex items-center gap-2.5">
              <Camera className="h-5 w-5 text-[#F05A3B]" aria-hidden="true" />
              <p className="text-sm font-bold text-[#14162B]">
                Loving this live photo wall? Make your own GatherRoom for your next celebration.
              </p>
            </div>
            <Link
              to="/host"
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-[#F05A3B] px-4 text-xs font-extrabold text-white hover:bg-[#D94527]"
            >
              Make your own photo wall
            </Link>
          </section>
        </>
      )}

      {!code && <PiShareBanner onToast={onToast} />}
    </main>
  );
}

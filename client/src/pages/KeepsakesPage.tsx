import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Archive,
  BookHeart,
  Mic,
  Search,
  Sparkles,
  Square,
} from 'lucide-react';
import {
  apiJson,
  rememberCohostTokenFromUrl,
  triggerFileDownload,
  usePageMeta,
  type RoomData,
} from '../utils/api';
import { buildStoreZip, dataUrlToBytes, type ZipEntryInput } from '../utils/zipBuilder';
import { sanitizeGuestText } from '../utils/triviaTools';
import { EmptyStateCard, ErrorStateCard, LoadingSkeletonGrid } from '../components/StateViews';
import { useWrites } from '../components/WriteFeedback';

interface Props {
  onToast: (kind: 'success' | 'error', text: string) => void;
}

export function KeepsakesPage({ onToast }: Props) {
  const { write } = useWrites();
  const { code } = useParams();
  const activeCode = (code || 'DEMO26').toUpperCase();

  usePageMeta('Guestbook & Keepsake Engine — Room ' + activeCode + ' | GatherRoom');

  const [room, setRoom] = useState<RoomData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // "Find My Photos" filter
  const [searchQuery, setSearchQuery] = useState('');

  // Guestbook form
  const [gbName, setGbName] = useState('');
  const [gbMessage, setGbMessage] = useState('');
  const [audioSec, setAudioSec] = useState(0);
  const [recording, setRecording] = useState(false);
  const [savingGb, setSavingGb] = useState(false);
  const timerRef = useRef<number | null>(null);

  const loadRoom = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiJson<{ room: RoomData }>('/api/rooms/' + activeCode);
      setRoom(res.room);
    } catch (e: any) {
      setError(String(e?.message || 'Could not load keepsakes'));
    } finally {
      setLoading(false);
    }
  }, [activeCode]);

  useEffect(() => {
    rememberCohostTokenFromUrl(activeCode);
  }, [activeCode]);

  useEffect(() => {
    loadRoom();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [loadRoom]);

  const approvedPhotos = useMemo(
    () => (room ? room.photos.filter((p) => p.status === 'approved') : []),
    [room]
  );

  const filteredPhotos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return approvedPhotos;
    return approvedPhotos.filter(
      (p) =>
        p.guestName.toLowerCase().includes(q) ||
        p.caption.toLowerCase().includes(q) ||
        p.tableTag.toLowerCase().includes(q)
    );
  }, [approvedPhotos, searchQuery]);

  function toggleVoiceNote() {
    if (recording) {
      setRecording(false);
      if (timerRef.current) clearInterval(timerRef.current);
      onToast('success', 'Attached ' + Math.max(3, audioSec) + 's voice wish to your note!');
      return;
    }
    setAudioSec(0);
    setRecording(true);
    timerRef.current = window.setInterval(() => {
      setAudioSec((s) => {
        if (s >= 30) {
          setRecording(false);
          if (timerRef.current) clearInterval(timerRef.current);
          return 30;
        }
        return s + 1;
      });
    }, 1000);
  }

  async function submitGuestbook(e: React.FormEvent) {
    e.preventDefault();
    if (!room || !gbMessage.trim()) return;
    setSavingGb(true);
    try {
      await write<{ guestbook: RoomData['guestbook'] }>({
        key: room.code + ':guestbook',
        path: '/api/rooms/' + room.code + '/guestbook',
        body: {
          guestName: sanitizeGuestText(gbName || 'Warm Guest', 'Warm Guest'),
          message: sanitizeGuestText(gbMessage, 'Wishing you all the joy!'),
          audioDurationSec: audioSec,
        },
        expect: { guestbook: 'array' },
        failure: 'Could not save your guestbook note',
        success: 'Signed the digital guestbook!',
        onRetryStart: () => setSavingGb(true),
        onSuccess: (res) => {
          setSavingGb(false);
          setRoom((prev) => (prev ? { ...prev, guestbook: res.guestbook } : prev));
          setGbMessage((current) => (current === gbMessage ? '' : current));
          setAudioSec(0);
        },
        onFailure: () => setSavingGb(false),
      });
    } finally {
      setSavingGb(false);
    }
  }

  function handleDownloadZip() {
    if (!room) return;
    const entries: ZipEntryInput[] = [];
    approvedPhotos.forEach((ph, idx) => {
      const { bytes, ext } = dataUrlToBytes(ph.dataUrl);
      entries.push({
        name: 'photos/' + String(idx + 1).padStart(2, '0') + '-' + ph.id + '.' + ext,
        data: bytes,
      });
    });
    const gbLines = [
      room.title + ' — GatherRoom Keepsake Guestbook',
      'Room Code: ' + room.code,
      '========================================',
      '',
      ...room.guestbook.map(
        (g) =>
          g.guestName +
          (g.audioDurationSec ? ' [Voice Note ' + g.audioDurationSec + 's]' : '') +
          ': ' +
          g.message
      ),
    ];
    entries.push({ name: 'guestbook.txt', data: gbLines.join('\n') });

    const zipBytes = buildStoreZip(entries);
    const copy = new Uint8Array(zipBytes.length);
    copy.set(zipBytes);
    triggerFileDownload(
      new Blob([copy.buffer], { type: 'application/zip' }),
      'GatherRoom-' + room.code + '-Keepsakes.zip'
    );
    onToast('success', 'Downloaded Keepsake ZIP (' + approvedPhotos.length + ' photos + guestbook.txt)!');
  }

  return (
    <main id="main" className="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to={'/room/' + activeCode}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#14162B]/15 bg-white px-3.5 text-xs font-bold text-[#14162B] hover:bg-[#14162B]/5"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Room {activeCode}
          </Link>
          <div>
            <h1 className="text-2xl font-black text-[#14162B]">Guestbook &amp; Keepsake Engine</h1>
            <p className="text-xs text-[#525870]">
              Next-morning highlight reel, Find My Photos filter &amp; 1-tap full-res ZIP
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDownloadZip}
          disabled={!room}
          className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-[#F05A3B] px-5 text-sm font-extrabold text-white shadow-md hover:bg-[#D94527] disabled:opacity-50"
        >
          <Archive className="h-4 w-4" aria-hidden="true" />
          Download Full-Res ZIP
        </button>
      </div>

      {loading && <LoadingSkeletonGrid count={3} />}
      {!loading && error && <ErrorStateCard message={error} onRetry={loadRoom} />}

      {!loading && !error && room && (
        <>
          {/* Next-Morning Highlight Reel + Find My Photos */}
          <section className="rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-[#EAB308]" aria-hidden="true" />
                <h2 className="text-lg font-extrabold text-[#14162B]">
                  Next-Morning Highlight Reel &amp; Find My Photos
                </h2>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#525870]" aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Find by guest name or table..."
                  aria-label="Find my photos by guest name or table"
                  className="min-h-[44px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] pl-10 pr-3 text-sm text-[#14162B]"
                />
              </div>
            </div>

            {filteredPhotos.length === 0 ? (
              <div className="mt-5">
                <EmptyStateCard
                  title="No matching photos found"
                  description="Try clearing your filter to browse the entire highlight reel."
                  ctaLabel="Show All Photos"
                  onCta={() => setSearchQuery('')}
                />
              </div>
            ) : (
              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredPhotos.map((ph) => (
                  <article key={ph.id} className="overflow-hidden rounded-2xl border border-[#14162B]/10 bg-[#FAF8F5]">
                    <img src={ph.dataUrl} alt={ph.caption} className="h-48 w-full object-cover" />
                    <div className="p-3.5">
                      <p className="text-sm font-bold text-[#14162B] [overflow-wrap:anywhere]">{ph.caption}</p>
                      <p className="text-xs text-[#525870] [overflow-wrap:anywhere]">{ph.guestName} • {ph.tableTag || 'Main Hall'}</p>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Digital Guestbook (Text + 30s Audio Wishes) */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[0.9fr_1.1fr]">
            <form onSubmit={submitGuestbook} className="h-fit rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
              <div className="flex items-center gap-2">
                <BookHeart className="h-5 w-5 text-[#F05A3B]" aria-hidden="true" />
                <h2 className="text-lg font-extrabold text-[#14162B]">Sign the Digital Guestbook</h2>
              </div>
              <p className="mt-1 text-xs text-[#525870]">
                Leave a written keepsake wish or attach a 30-second voice note.
              </p>

              <input
                type="text"
                value={gbName}
                onChange={(e) => setGbName(e.target.value)}
                placeholder="Your name"
                aria-label="Guestbook name"
                className="mt-4 min-h-[44px] w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3.5 text-sm text-[#14162B]"
              />
              <textarea
                id="guestbook-message"
                rows={3}
                required
                value={gbMessage}
                onChange={(e) => setGbMessage(e.target.value)}
                placeholder="Write a message for the hosts..."
                aria-label="Guestbook message"
                className="mt-2.5 w-full rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] p-3.5 text-sm text-[#14162B]"
              />

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={toggleVoiceNote}
                  className={
                    'inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-bold transition ' +
                    (recording
                      ? 'bg-[#DC2626] text-white'
                      : 'border border-[#14162B]/15 bg-[#FAF8F5] text-[#14162B] hover:bg-[#14162B]/5')
                  }
                >
                  {recording ? <Square className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4 text-[#F05A3B]" aria-hidden="true" />}
                  {recording ? 'Stop Voice Note (' + audioSec + 's / 30s)' : audioSec > 0 ? 'Voice Note Attached (' + audioSec + 's)' : 'Record 30s Voice Wish'}
                </button>

                <button
                  type="submit"
                  disabled={savingGb}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#14162B] px-5 text-sm font-extrabold text-white hover:bg-[#23274A]"
                >
                  {savingGb ? 'Saving...' : 'Post Wish'}
                </button>
              </div>
            </form>

            <section className="space-y-3">
              <h2 className="text-lg font-extrabold text-[#14162B]">
                Guestbook Wishes ({room.guestbook.length})
              </h2>
              {room.guestbook.length === 0 && (
                <div data-testid="guestbook-empty">
                  <EmptyStateCard
                    title="No guestbook wishes yet"
                    description="Be the first to leave a written wish or a 30-second voice note for the hosts."
                    ctaLabel="Write the first wish"
                    onCta={() => {
                      const input = document.getElementById('guestbook-message');
                      if (input) {
                        input.scrollIntoView({ block: 'center' });
                        input.focus({ preventScroll: true });
                      }
                    }}
                  />
                </div>
              )}
              {room.guestbook.map((entry) => (
                <article
                  key={entry.id}
                  className="flex items-start gap-3.5 rounded-3xl border border-[#14162B]/10 bg-white p-4 shadow-xs"
                >
                  {entry.selfieDataUrl ? (
                    <img
                      src={entry.selfieDataUrl}
                      alt={entry.guestName + ' selfie'}
                      className="h-14 w-14 shrink-0 rounded-2xl object-cover"
                    />
                  ) : (
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#F05A3B]/15 text-lg font-black text-[#F05A3B]">
                      {entry.guestName.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-extrabold text-[#14162B] [overflow-wrap:anywhere]">{entry.guestName}</p>
                      {entry.audioDurationSec > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#10B981]/15 px-2.5 py-0.5 text-xs font-bold text-[#065F46]">
                          <Mic className="h-3 w-3" aria-hidden="true" />
                          {entry.audioDurationSec}s Audio Wish
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-[#525870] [overflow-wrap:anywhere]">{entry.message}</p>
                  </div>
                </article>
              ))}
            </section>
          </div>
        </>
      )}
    </main>
  );
}

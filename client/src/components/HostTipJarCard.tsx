import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Clock, Gift, ShieldCheck } from 'lucide-react';
import type { TipReceiptItem } from '../utils/api';
import { useWrites } from './WriteFeedback';

interface Props {
  roomCode: string;
  hostPiHandle: string;
  receipts: TipReceiptItem[];
  onUpdated: (receipts: TipReceiptItem[]) => void;
  /** Host, co-host or demo host view. Guests never see the host-only Confirm Receipt control. */
  canManage: boolean;
}

/**
 * STRICT ZERO-CUSTODY GUARDRAIL:
 * Guest-to-host tips / Gift Jar NEVER route through DevWright's PI_API_KEY app wallet.
 * Renders a direct peer-to-peer payment-request card with the host's Pi username + QR code
 * + optional host-confirmed receipt log.
 */
export function HostTipJarCard({ roomCode, hostPiHandle, receipts, onUpdated, canManage }: Props) {
  const { write } = useWrites();
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [guestName, setGuestName] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const cleanHandle = hostPiHandle.startsWith('@') ? hostPiHandle : '@' + hostPiHandle;
  const walletUri = 'pi://wallet/send?recipient=' + encodeURIComponent(cleanHandle.replace(/^@/, ''));

  useEffect(() => {
    QRCode.toDataURL(walletUri, { width: 168, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [walletUri]);

  async function logReceipt(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await write<{ tipReceipts: TipReceiptItem[] }>({
        key: roomCode + ':tip:create',
        path: '/api/rooms/' + roomCode + '/tips',
        body: { guestName: guestName.trim() || 'Generous Guest', note: note.trim() },
        expect: { tipReceipts: 'array' },
        failure: 'Could not log your direct gift note',
        success: 'Logged direct gift note for ' + cleanHandle,
        onSuccess: (res) => {
          onUpdated(res.tipReceipts);
          setNote('');
        },
      });
    } finally {
      setSaving(false);
    }
  }

  async function confirmReceipt(id: string) {
    await write<{ tipReceipts: TipReceiptItem[] }>({
      key: roomCode + ':tip:confirm:' + id,
      path: '/api/rooms/' + roomCode + '/tips',
      body: { confirmReceiptId: id },
      expect: { tipReceipts: 'array' },
      failure: 'Could not confirm the direct gift receipt',
      success: 'Confirmed direct gift receipt',
      onSuccess: (res) => onUpdated(res.tipReceipts),
    });
  }

  return (
    <section className="min-w-0 rounded-3xl border border-[#14162B]/10 bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#EAB308]/15 text-[#A16207]">
            <Gift className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-[#14162B]">Direct Host Gift / Tip Jar</h3>
            <p className="text-xs text-[#525870]">Zero custody — peer-to-peer straight to host Pi Wallet</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-[#10B981]/12 px-3 py-1 text-xs font-bold text-[#065F46]">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          Direct to {cleanHandle}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-[160px_1fr]">
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[#14162B]/10 bg-[#FAF8F5] p-3">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt={'Pi Wallet QR for ' + cleanHandle} className="h-36 w-36 rounded-xl" />
          ) : (
            <div className="skeleton-shimmer h-36 w-36 rounded-xl" />
          )}
          <span className="mt-2 text-xs font-bold text-[#14162B]">{cleanHandle}</span>
        </div>

        <form onSubmit={logReceipt} className="flex flex-col gap-3">
          <p className="text-xs text-[#525870]">
            Scan with Pi Wallet to send a direct gift to <strong>{cleanHandle}</strong>. GatherRoom never
            touches or routes guest tips. Leave an optional note below so the host can confirm receipt:
          </p>
          <input
            type="text"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            placeholder="Your name (optional)"
            aria-label="Your name for gift note"
            className="min-h-[44px] rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3.5 text-sm text-[#14162B]"
          />
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Gift note (e.g. Honeymoon coffee in Kyoto!)"
            aria-label="Gift note"
            className="min-h-[44px] rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-3.5 text-sm text-[#14162B]"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#14162B] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#23274A]"
          >
            {saving ? 'Logging note...' : 'Log Direct Gift Note'}
          </button>
        </form>
      </div>

      {receipts.length > 0 && (
        <div className="mt-4 space-y-2 border-t border-[#14162B]/10 pt-4">
          <p className="text-xs font-bold uppercase tracking-wider text-[#525870]">Host-Confirmed Receipts</p>
          {receipts.slice(0, 4).map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FAF8F5] px-3 py-2 text-xs"
            >
              <div className="min-w-0 max-w-full [overflow-wrap:anywhere]">
                <span className="font-bold text-[#14162B]">{r.guestName}</span>
                {r.note && <span className="text-[#525870]"> — {r.note}</span>}
              </div>
              {r.hostConfirmed ? (
                <span className="inline-flex items-center gap-1 font-bold text-[#065F46]">
                  <CheckCircle2 className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
                  Host Confirmed
                </span>
              ) : canManage ? (
                <button
                  type="button"
                  onClick={() => confirmReceipt(r.id)}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-[#14162B]/15 bg-white px-3 text-xs font-bold text-[#14162B] hover:bg-[#14162B]/5"
                >
                  Confirm Receipt
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 font-semibold text-[#525870]" data-testid="tip-awaiting-host">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  Awaiting host confirmation
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

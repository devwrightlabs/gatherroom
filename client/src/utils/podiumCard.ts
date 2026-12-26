import QRCode from 'qrcode';

export interface PodiumWinner {
  playerName: string;
  score: number;
  teamName?: string;
}

export async function renderPodiumPngDataUrl(
  roomTitle: string,
  roomCode: string,
  joinUrl: string,
  topThree: PodiumWinner[]
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const grad = ctx.createLinearGradient(0, 0, 1080, 1080);
  grad.addColorStop(0, '#14162B');
  grad.addColorStop(1, '#1F2347');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1080, 1080);

  ctx.fillStyle = 'rgba(240, 90, 59, 0.22)';
  ctx.beginPath(); ctx.arc(140, 130, 110, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(234, 179, 8, 0.18)';
  ctx.beginPath(); ctx.arc(960, 180, 130, 0, Math.PI * 2); ctx.fill();

  ctx.fillStyle = '#F05A3B';
  ctx.font = '700 28px system-ui, sans-serif';
  ctx.fillText('GATHERROOM  •  LIVE TRIVIA PODIUM', 72, 92);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 46px system-ui, sans-serif';
  ctx.fillText(roomTitle.slice(0, 32), 72, 158);

  ctx.fillStyle = '#9CA3AF';
  ctx.font = '600 24px system-ui, sans-serif';
  ctx.fillText('Bragging Rights Only  •  Zero Wagering  •  Room ' + roomCode.toUpperCase(), 72, 202);

  const slots = [
    { idx: 1, x: 90, y: 440, w: 270, h: 310, color: '#94A3B8', medal: '2ND' },
    { idx: 0, x: 405, y: 340, w: 270, h: 410, color: '#EAB308', medal: '1ST' },
    { idx: 2, x: 720, y: 500, w: 270, h: 250, color: '#F05A3B', medal: '3RD' },
  ];

  for (const s of slots) {
    const winner = topThree[s.idx];
    ctx.fillStyle = s.color;
    ctx.fillRect(s.x, s.y, s.w, s.h);
    ctx.fillStyle = '#14162B';
    ctx.font = '800 40px system-ui, sans-serif';
    ctx.fillText(s.medal, s.x + 24, s.y + 56);
    if (winner) {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 28px system-ui, sans-serif';
      ctx.fillText(winner.playerName.slice(0, 16), s.x + 18, s.y - 46);
      ctx.fillStyle = '#EAB308';
      ctx.font = '700 24px system-ui, sans-serif';
      ctx.fillText(winner.score.toLocaleString() + ' pts', s.x + 18, s.y - 14);
    }
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(72, 816, 936, 196);
  ctx.fillStyle = '#14162B';
  ctx.font = '800 30px system-ui, sans-serif';
  ctx.fillText('Host your own live trivia + photo wall', 260, 896);
  ctx.fillStyle = '#525870';
  ctx.font = '500 22px system-ui, sans-serif';
  ctx.fillText('Scan QR or visit ' + joinUrl.slice(0, 42), 260, 940);

  const qrUrl = await QRCode.toDataURL(joinUrl, { width: 156, margin: 1 });
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('QR image load failed'));
    img.src = qrUrl;
  });
  ctx.drawImage(img, 92, 836, 156, 156);

  return canvas.toDataURL('image/png');
}

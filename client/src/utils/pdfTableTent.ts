import QRCode from 'qrcode';

export interface TableTentOptions {
  roomTitle: string;
  roomCode: string;
  joinUrl: string;
  welcomeLine?: string;
  tableNumber?: string;
}

function escapePdfText(text: string): string {
  return text
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .slice(0, 90);
}

export function buildQrTableTentPdf(opts: TableTentOptions): Uint8Array {
  const qr = QRCode.create(opts.joinUrl, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const pageW = 612;
  const pageH = 792;

  const qrDrawSize = 230;
  const qrStartX = (pageW - qrDrawSize) / 2;
  const qrStartY = 305;
  const cell = qrDrawSize / size;

  const ops: string[] = [];

  ops.push('0.98 0.97 0.96 rg');
  ops.push('36 36 540 720 re f');

  ops.push('0.08 0.09 0.17 rg');
  ops.push('36 626 540 130 re f');

  ops.push('0.94 0.35 0.23 rg');
  ops.push('36 620 540 6 re f');

  ops.push('1 1 1 rg');
  ops.push('BT /F2 13 Tf 64 720 Td (GATHERROOM  |  LIVE EVENT OS) Tj ET');
  ops.push('BT /F2 24 Tf 64 684 Td (' + escapePdfText(opts.roomTitle) + ') Tj ET');
  const welcome = opts.welcomeLine || 'Scan once to share photos, play live trivia & sign the guestbook';
  ops.push('0.92 0.93 0.97 rg');
  ops.push('BT /F1 12 Tf 64 652 Td (' + escapePdfText(welcome) + ') Tj ET');

  const boxRect = (qrStartX - 18).toFixed(2) + ' ' + (qrStartY - 18).toFixed(2) + ' ' + (qrDrawSize + 36).toFixed(2) + ' ' + (qrDrawSize + 36).toFixed(2);
  ops.push('1 1 1 rg');
  ops.push(boxRect + ' re f');
  ops.push('0.08 0.09 0.17 RG 1.5 w');
  ops.push(boxRect + ' re S');

  ops.push('0.08 0.09 0.17 rg');
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (qr.modules.get(row, col)) {
        const x = qrStartX + col * cell;
        const y = qrStartY + (size - 1 - row) * cell;
        ops.push(x.toFixed(2) + ' ' + y.toFixed(2) + ' ' + (cell + 0.15).toFixed(2) + ' ' + (cell + 0.15).toFixed(2) + ' re f');
      }
    }
  }

  ops.push('0.94 0.35 0.23 rg');
  ops.push('186 210 240 48 re f');
  ops.push('1 1 1 rg');
  ops.push('BT /F2 22 Tf 218 227 Td (ROOM CODE: ' + escapePdfText(opts.roomCode.toUpperCase()) + ') Tj ET');

  ops.push('0.08 0.09 0.17 rg');
  ops.push('BT /F2 13 Tf 72 164 Td (No app download required - works in Safari, Chrome & Pi Browser) Tj ET');
  ops.push('0.32 0.35 0.44 rg');
  ops.push('BT /F1 11 Tf 72 138 Td (Direct Link: ' + escapePdfText(opts.joinUrl) + ') Tj ET');
  if (opts.tableNumber) {
    ops.push('0.06 0.72 0.51 rg');
    ops.push('BT /F2 14 Tf 72 108 Td (Table Tag: ' + escapePdfText(opts.tableNumber) + ') Tj ET');
  }
  ops.push('0.32 0.35 0.44 rg');
  ops.push('BT /F1 10 Tf 72 64 Td (Fold along top line for table-tent display  |  Powered by GatherRoom) Tj ET');

  const stream = ops.join('\n');
  const enc = new TextEncoder();
  const streamBytes = enc.encode(stream);

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pageW + ' ' + pageH + '] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    '6 0 obj\n<< /Length ' + streamBytes.length + ' >>\nstream\n' + stream + '\nendstream\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(enc.encode(pdf).length);
    pdf += obj;
  }
  const xrefOffset = enc.encode(pdf).length;
  pdf += 'xref\n0 ' + (objects.length + 1) + '\n';
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF\n';

  return enc.encode(pdf);
}

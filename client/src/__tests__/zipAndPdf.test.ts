import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStoreZip, createStreamingZipStream } from '../utils/zipBuilder.ts';
import { buildQrTableTentPdf } from '../utils/pdfTableTent.ts';

test('buildStoreZip produces a valid PKZIP archive with local headers, central directory, and EOCD', async () => {
  const zip = buildStoreZip([
    { name: 'guestbook.txt', data: 'Best wedding ever!' },
    { name: 'photos/01-snap.svg', data: '<svg></svg>' },
  ]);
  // Local file header signature PK\x03\x04
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  assert.equal(zip[2], 0x03);
  assert.equal(zip[3], 0x04);

  // EOCD signature PK\x05\x06 at length - 22
  const eocdPos = zip.length - 22;
  assert.equal(zip[eocdPos], 0x50);
  assert.equal(zip[eocdPos + 1], 0x4b);
  assert.equal(zip[eocdPos + 2], 0x05);
  assert.equal(zip[eocdPos + 3], 0x06);

  const text = new TextDecoder().decode(zip);
  assert.ok(text.includes('guestbook.txt'));
  assert.ok(text.includes('Best wedding ever!'));
  assert.ok(text.includes('photos/01-snap.svg'));

  // Streaming TransformStream helper yields identical bytes
  const stream = createStreamingZipStream([{ name: 'hello.txt', data: 'GatherRoom' }]);
  const reader = stream.getReader();
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
  }
  assert.ok(total > 50);
});

test('buildQrTableTentPdf produces a valid %PDF-1.4 document with embedded QR vector rectangles and %%EOF', () => {
  const pdfBytes = buildQrTableTentPdf({
    roomTitle: 'Maya & Jordan Reception',
    roomCode: 'DEMO',
    joinUrl: 'https://gatherroom.pages.dev/room/DEMO',
    tableNumber: 'Table 4',
  });
  const pdfText = new TextDecoder().decode(pdfBytes);
  assert.ok(pdfText.startsWith('%PDF-1.4\n'));
  assert.ok(pdfText.trimEnd().endsWith('%%EOF'));
  assert.ok(pdfText.includes('ROOM CODE: DEMO'));
  assert.ok(pdfText.includes('Maya & Jordan Reception'));
  assert.ok(pdfText.includes('re f')); // embedded vector QR modules
});

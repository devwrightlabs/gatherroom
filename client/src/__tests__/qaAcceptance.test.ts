import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ApiError, SERVER_ERROR_MESSAGE, apiJson, apiWriteJson } from '../utils/api';
import { WriteController, type WriteScope } from '../utils/writes';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function respond(body: string, status: number, type = 'application/json') {
  globalThis.fetch = async () => new Response(body, { status, headers: { 'content-type': type } });
}

async function errorOf(run: () => Promise<unknown>): Promise<ApiError> {
  try {
    await run();
  } catch (e) {
    assert.ok(e instanceof ApiError);
    return e;
  }
  throw new Error('expected failure');
}

const src = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('QA 2: every 5xx read and write maps to the fixed friendly message', async () => {
  const cases: [number, string, string][] = [
    [500, 'Internal Server Error', 'text/plain'],
    [500, JSON.stringify({ message: 'Your event data is safe. RAW_DB_TRACE: sqlite failure at /srv/worker.js:123' }), 'application/json'],
    [500, '<html><body>Internal Server Error</body></html>', 'text/html'],
    [502, JSON.stringify({ error: 'Bad gateway' }), 'application/json'],
    [503, JSON.stringify({ error: 'ROOM_STORAGE_UNAVAILABLE', message: 'Room storage is temporarily unavailable.' }), 'application/json'],
  ];
  for (const [status, body, type] of cases) {
    respond(body, status, type);
    const read = await errorOf(() => apiJson('/api/rooms/DEMO26'));
    assert.equal(read.message, SERVER_ERROR_MESSAGE, 'read ' + status);
    respond(body, status, type);
    const write = await errorOf(() => apiWriteJson('/api/rooms/DEMO26/tips', { guestName: 'Guest' }));
    assert.equal(write.message, SERVER_ERROR_MESSAGE, 'write ' + status);
    assert.equal(write.status, status);
  }
  assert.equal(SERVER_ERROR_MESSAGE, 'Something went wrong on our side. Please try again.');
});

test('QA 2: tip confirmation and Pi sign-in 500s show the friendly message with Retry available', async () => {
  for (const path of ['/api/rooms/DEMO26/tips', '/api/auth/pi']) {
    respond('Internal Server Error', 500, 'text/plain');
    const controller = new WriteController(() => {});
    const scope: WriteScope = { active: true };
    await controller.write(scope, {
      key: path,
      path,
      body: {},
      expect: {},
      failure: 'Could not finish',
      success: 'Done',
      onSuccess: () => {},
    });
    const failures = controller.getSnapshot();
    assert.equal(failures.length, 1, path);
    assert.equal(failures[0].message, SERVER_ERROR_MESSAGE, path);
    assert.equal(typeof failures[0].retry, 'function', path);
  }
});

test('QA 2: 4xx messages are allowlisted; unknown 4xx text is replaced', async () => {
  respond(JSON.stringify({ error: 'UNAUTHORIZED', message: 'Sign in with Pi as the host, or use a co-host link.' }), 401);
  assert.equal(
    (await errorOf(() => apiWriteJson('/api/rooms/DEMO26/tips', {}))).message,
    'Sign in with Pi as the host, or use a co-host link.'
  );
  respond(JSON.stringify({ error: 'Room not found' }), 404);
  assert.equal((await errorOf(() => apiJson('/api/rooms/ZZZZ'))).message, 'We could not find that room. Check the room code and try again.');

  respond(JSON.stringify({ error: 'SQLITE_INTERNAL', message: 'SQLITE_ERROR: no such table rooms at db.js:42' }), 400);
  const unknown = await errorOf(() => apiWriteJson('/api/rooms', {}));
  assert.equal(unknown.message, 'That request could not be completed. Please check your details and try again.');
  assert.equal(unknown.code, 'SQLITE_INTERNAL');

  respond(JSON.stringify({ message: 'stack trace leak' }), 403);
  assert.equal((await errorOf(() => apiJson('/api/rooms/DEMO26'))).message, 'You do not have permission to do that.');
});

test('QA 3: tip receipt confirmation is host-only; guests see Awaiting host confirmation', () => {
  const card = src('components/HostTipJarCard.tsx');
  assert.match(card, /canManage: boolean;/);
  assert.match(card, /\) : canManage \? \(\s*<button[\s\S]*?Confirm Receipt/);
  assert.match(card, /Awaiting host confirmation/);
  const page = src('pages/HostRoomPage.tsx');
  assert.match(page, /<HostTipJarCard\s+roomCode=\{room\.code\}\s+canManage=\{canManage\}/);
});

test('QA 4: checkout hides Pay until signed in and offers Retry after a failed Pi sign-in', () => {
  const modal = src('components/PegPayCheckoutModal.tsx');
  assert.match(modal, /\{authStatus === 'authenticated' && \(\s*<button[\s\S]*?handleConfirm/);
  assert.match(modal, /setSignInFailed\(true\);\s*setErr\(checkoutSignInErrorCopy\(e\)\)/);
  assert.match(modal, /signInFailed \? 'Retry' : 'Sign in with Pi'/);
});

test('QA 1: create form offers labeled starter content, off by default', () => {
  const page = src('pages/HostRoomPage.tsx');
  assert.match(page, /const \[newStarterContent, setNewStarterContent\] = useState\(false\)/);
  assert.match(page, /starterContent: newStarterContent/);
  assert.match(page, /Add optional starter content/);
});

test('QA 5: empty lists render EmptyStateCard with one CTA', () => {
  const leagues = src('pages/LeaguesPage.tsx');
  assert.match(leagues, /leagues\.length === 0 && \(\s*<EmptyStateCard/);
  const play = src('pages/PartySuitePage.tsx');
  assert.match(play, /room\.polls\.length === 0 && \(/);
  assert.match(play, /room\.icebreakers\.length === 0 && \(/);
  assert.match(play, /room\.raffleDraws\.length === 0 && \(/);
  assert.equal((play.match(/<EmptyStateCard/g) || []).length, 7);
  for (const id of ['polls-empty', 'icebreakers-empty', 'raffle-empty']) {
    const section = play.slice(play.indexOf('data-testid="' + id + '"')).split('</div>')[0];
    assert.equal((section.match(/<EmptyStateCard/g) || []).length, 1, id);
  }
  const keepsakes = src('pages/KeepsakesPage.tsx');
  assert.match(keepsakes, /room\.guestbook\.length === 0 && \(/);
});

test('QA 6: mobile nav and big-screen back link stay on one line at 375px', () => {
  const header = src('components/Header.tsx');
  assert.match(header, /mobileLabel: 'Party'/);
  assert.match(header, /whitespace-nowrap/);
  // Only the username may be truncated; navigation labels and action buttons must stay intact.
  const withoutUsername = header.replace(/<span\s+data-testid="header-username"[\s\S]*?<\/span>/, '');
  assert.doesNotMatch(withoutUsername, /truncate|text-overflow|overflow-hidden/);
  const screen = src('pages/BigScreenPage.tsx');
  assert.match(screen, /aria-label="Back to Command Deck"/);
  assert.match(screen, /whitespace-nowrap[\s\S]{0,200}Back\n/);
});

test('QA 7: ToastBanner wraps long unbroken messages and keeps Close shrink-resistant', () => {
  const views = src('components/StateViews.tsx');
  const banner = views.slice(views.indexOf('export function ToastBanner'));
  assert.match(banner, /<div className="flex min-w-0 items-center gap-2\.5">/);
  assert.match(banner, /<span className="min-w-0 \[overflow-wrap:anywhere\]">\{toast\.text\}<\/span>/);
  assert.match(banner, /min-h-\[44px\] min-w-\[44px\] shrink-0[^>]*>\s*Close/);
});

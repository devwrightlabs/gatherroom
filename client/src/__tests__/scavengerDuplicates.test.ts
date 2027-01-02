import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { WriteController } from '../utils/writes';
import { ApiError, type ScavengerItem } from '../utils/api';
import { hasMissingStarterChallenges, STARTER_SCAVENGER_CHALLENGES } from '../utils/scavenger';
import { ScavengerStarterAction } from '../components/ScavengerStarterAction';
import { Header } from '../components/Header';
import { MemoryRouter } from 'react-router-dom';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const custom: ScavengerItem = { id: 'sc_custom', title: 'Find someone wearing blue', points: 100 };
const starters: ScavengerItem[] = STARTER_SCAVENGER_CHALLENGES.map((ch) => ({ ...ch, points: 100 }));

function renderAction(challenges: ScavengerItem[], saving = false): string {
  return renderToStaticMarkup(createElement(ScavengerStarterAction, { challenges, saving, onAdd: () => {} }));
}

test('duplicate scavenger error shows a clear message and does not report success', async () => {
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        error: 'SCAVENGER_DUPLICATE',
        message: 'This challenge is already in the scavenger hunt. Enter a different challenge.',
      }),
      { status: 409, headers: { 'content-type': 'application/json' } }
    );

  const toasts: string[] = [];
  let applied = false;
  const controller = new WriteController((_kind, text) => toasts.push(text));
  const result = await controller.write<{ scavengerChallenges: ScavengerItem[] }>(
    { active: true },
    {
      key: 'TEST:scavenger:add:custom',
      path: '/api/rooms/TEST/scavenger',
      body: { mode: 'custom', challenges: [{ title: custom.title }] },
      expect: { scavengerChallenges: 'array' },
      failure: 'Could not add scavenger challenges',
      success: 'Added scavenger challenge',
      onSuccess: () => { applied = true; },
    }
  );

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.error instanceof ApiError);
    assert.equal(result.error.status, 409);
  }
  assert.equal(applied, false);
  assert.deepEqual(toasts, []);
  assert.equal(
    controller.getSnapshot()[0]?.message,
    'This challenge is already in the scavenger hunt. Enter a different challenge.'
  );
});

test('starter action stays visible while custom or partial challenges leave starters missing', () => {
  assert.match(renderAction([custom]), />Add starter challenges<\/button>/);
  assert.match(renderAction([custom, starters[0], starters[1]]), />Add starter challenges<\/button>/);
  assert.match(renderAction([custom], true), /<button[^>]*disabled=""[^>]*>Adding challenges\.\.\.<\/button>/);

  assert.equal(renderAction([custom, ...starters]), '');
  assert.equal(
    renderAction(starters.map((ch, i) => ({
      ...ch,
      id: 'sc_manual_' + i,
      title: '  ' + ch.title.toUpperCase().replaceAll(' ', '   ') + ' ',
    }))),
    ''
  );
  assert.equal(hasMissingStarterChallenges([custom]), true);
  assert.equal(hasMissingStarterChallenges(starters), false);
});

test('client starter challenges match the Worker and the action is limited to room managers', () => {
  const worker = readFileSync(new URL('../../../pages/_worker.js', import.meta.url), 'utf8');
  const serverStarters = Array.from(
    worker.matchAll(/\{ id: '(sc_starter_\d+)', title: '([^']+)'/g),
    (match) => ({ id: match[1], title: match[2] })
  );
  assert.deepEqual(serverStarters, STARTER_SCAVENGER_CHALLENGES.map((ch) => ({ ...ch })));

  const play = readFileSync(new URL('../pages/PartySuitePage.tsx', import.meta.url), 'utf8');
  assert.match(
    play,
    /canManageDecks && room\.scavengerChallenges\.length > 0 && \(\s*<ScavengerStarterAction/
  );
  assert.match(play, /onAdd=\{\(\) => void addScavengerChallenges\('starter'\)\}/);
});

test('signed-in header keeps Sign out on one line and truncates long usernames', () => {
  const username = 'very_long_username_'.repeat(6);
  const html = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(Header, { user: { uid: 'test', username }, onSignOut: () => {} })
    )
  );
  const name = html.match(/<span[^>]*data-testid="header-username"[^>]*>@[^<]*<\/span>/)?.[0];
  assert.ok(name);
  for (const cls of ['min-w-0', 'truncate']) assert.ok(name.includes(cls), cls);
  assert.ok(name.includes('title="@' + username + '"'));

  const signOut = html.match(/<button[^>]*>\s*Sign out\s*<\/button>/)?.[0];
  assert.ok(signOut);
  for (const cls of ['whitespace-nowrap', 'shrink-0', 'min-h-[44px]', 'min-w-[44px]']) {
    assert.ok(signOut.includes(cls), cls);
  }
});

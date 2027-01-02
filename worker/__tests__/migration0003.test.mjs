import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const migration = (name) => readFileSync(join(root, 'migrations', name), 'utf8');
const M1 = '0001_init.sql';
const M2 = '0002_room_states.sql';
const M3 = '0003_unique_scavenger_titles.sql';

function precheck() {
  const match = migration(M3).match(/-- BEGIN PRECHECK\n([\s\S]*?)-- END PRECHECK/);
  assert.ok(match, 'migration documents a duplicate pre-check');
  return match[1].split('\n').filter(Boolean).map((line) => line.replace(/^-- ?/, '')).join('\n');
}


const quote = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const seed = [
  "INSERT INTO rooms (id, code, title, host_uid, cohost_token, host_username) VALUES ('room_a', 'AAAA', 'Room A', 'host', 'cohost', 'host'), ('room_b', 'BBBB', 'Room B', 'host', 'cohost', 'host');",
  "INSERT INTO scavenger_challenges (id, room_id, title, points) VALUES ('existing', 'room_a', '  Find   the  CAKE ', 100);",
].join('\n');
const insert = (id, room, title) =>
  'INSERT INTO scavenger_challenges (id, room_id, title, points) VALUES (' +
  [id, room, title].map(quote).join(', ') + ', 100);';
const uniqueError = /UNIQUE constraint failed:.*scavenger_challenges\.room_id.*scavenger_challenges\.normalized_title/s;

async function verify(db) {
  await db.exec(seed);
  assert.deepEqual(await db.all(precheck()), []);
  await db.applyThird();

  const indexes = await db.all("PRAGMA index_list('scavenger_challenges')");
  const index = indexes.find((i) => i.name === 'idx_scavenger_challenges_room_normalized_title');
  assert.ok(index);
  assert.equal(Number(index.unique), 1);
  const columns = await db.all("PRAGMA index_info('idx_scavenger_challenges_room_normalized_title')");
  assert.deepEqual(columns.map((c) => c.name), ['room_id', 'normalized_title']);

  assert.deepEqual(
    await db.all("SELECT title, normalized_title FROM scavenger_challenges WHERE id = 'existing'"),
    [{ title: '  Find   the  CAKE ', normalized_title: 'find the cake' }]
  );

  await assert.rejects(async () => db.exec(insert('dup1', 'room_a', 'find the cake')), uniqueError);
  await assert.rejects(async () => db.exec(insert('dup2', 'room_a', ' FIND\u00a0 the\tCAKE  ')), uniqueError);

  await db.exec(insert('other_room', 'room_b', 'Find the cake'));
  await db.exec(insert('dance', 'room_a', "Take everyone's  PHOTO"));
  await assert.rejects(async () => db.exec(insert('dup3', 'room_a', "take everyone's photo")), uniqueError);

  await db.exec(insert('strasse', 'room_a', 'Straße photo'));
  await assert.rejects(async () => db.exec(insert('dup4', 'room_a', 'STRASSE PHOTO')), uniqueError);

  await assert.rejects(
    async () => db.exec("UPDATE scavenger_challenges SET title = 'FIND THE CAKE' WHERE id = 'dance';"),
    uniqueError
  );
  await db.exec("UPDATE scavenger_challenges SET normalized_title = 'bypass' WHERE id = 'dance';");
  await db.exec("UPDATE scavenger_challenges SET points = 200 WHERE id = 'dance';");

  const rows = await db.all('SELECT id, room_id, title, normalized_title, points FROM scavenger_challenges ORDER BY id');
  assert.deepEqual(rows.map((r) => r.id), ['dance', 'existing', 'other_room', 'strasse']);
  assert.deepEqual(rows.find((r) => r.id === 'dance'), {
    id: 'dance',
    room_id: 'room_a',
    title: "Take everyone's  PHOTO",
    normalized_title: "take everyone's photo",
    points: 200,
  });
}

test('migration 0003 enforces unique normalized scavenger titles in SQLite', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(migration(M1));
  sqlite.exec(migration(M2));
  await verify({
    exec: async (sql) => sqlite.exec(sql),
    all: async (sql) => sqlite.prepare(sql).all().map((row) => ({ ...row })),
    applyThird: async () => sqlite.exec(migration(M3)),
  });
});

test('migration 0003 pre-check finds existing duplicates and preserves them when the index cannot be created', (t) => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(migration(M1));
  sqlite.exec(migration(M2));
  sqlite.exec(seed);
  sqlite.exec(insert('duplicate', 'room_a', 'FIND THE CAKE'));
  sqlite.exec(insert('different_room', 'room_b', 'Find the cake'));

  assert.deepEqual(sqlite.prepare(precheck()).all().map((row) => ({ ...row })), [
    {
      room_id: 'room_a',
      normalized_title: 'find the cake',
      duplicate_count: 2,
      challenge_ids: 'existing,duplicate',
    },
  ]);

  sqlite.exec('BEGIN');
  assert.throws(() => sqlite.exec(migration(M3)), uniqueError);
  sqlite.exec('ROLLBACK');
  assert.deepEqual(
    sqlite.prepare('SELECT id FROM scavenger_challenges ORDER BY id').all().map((r) => r.id),
    ['different_room', 'duplicate', 'existing']
  );
});

function findWrangler() {
  if (process.env.WRANGLER_BIN) return process.env.WRANGLER_BIN;
  try {
    const require = createRequire(join(root, 'package.json'));
    const pkg = require.resolve('wrangler/package.json');
    const cli = join(pkg, '..', 'bin', 'wrangler.js');
    return existsSync(cli) ? cli : null;
  } catch {
    return null;
  }
}

const wrangler = findWrangler();
const d1Skip = wrangler ? false : 'Set WRANGLER_BIN to a local Wrangler executable to run this test against local D1';

test('migration 0003 applies to local D1 through Wrangler and rejects duplicate inserts', { skip: d1Skip }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gatherroom-d1-0003-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'migrations'));
  mkdirSync(join(dir, 'home'));
  for (const name of [M1, M2]) copyFileSync(join(root, 'migrations', name), join(dir, 'migrations', name));

  const config = join(dir, 'wrangler.toml');
  writeFileSync(config, [
    'name = "gatherroom-local-migration-test"',
    'compatibility_date = "2026-01-15"',
    '',
    '[[d1_databases]]',
    'binding = "DB"',
    'database_name = "gatherroom-local-migration-test"',
    'database_id = "11111111-1111-4111-8111-111111111111"',
    'migrations_dir = "migrations"',
    '',
  ].join('\n'));

  const env = {
    PATH: process.env.PATH,
    HOME: join(dir, 'home'),
    XDG_CONFIG_HOME: join(dir, 'home'),
    CI: '1',
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_WRITE_LOGS: 'false',
  };
  const persist = join(dir, 'state');

  function run(args) {
    const result = spawnSync(
      process.execPath,
      [wrangler, ...args, '--local', '--config', config, '--persist-to', persist],
      { cwd: dir, env, encoding: 'utf8', timeout: 60000 }
    );
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(result.stdout + '\n' + result.stderr);
    return result.stdout;
  }
  const apply = () => run(['d1', 'migrations', 'apply', 'DB', '--force']);
  const all = async (sql) => {
    const output = run(['d1', 'execute', 'DB', '--command', sql, '--json']);
    return JSON.parse(output.slice(output.indexOf('[')))[0].results;
  };

  apply();
  let sequence = 0;
  await verify({
    exec: async (sql) => {
      const file = join(dir, 'statement-' + ++sequence + '.sql');
      writeFileSync(file, sql);
      run(['d1', 'execute', 'DB', '--file', file]);
    },
    all,
    applyThird: async () => {
      copyFileSync(join(root, 'migrations', M3), join(dir, 'migrations', M3));
      apply();
      const applied = await all('SELECT name FROM d1_migrations ORDER BY id');
      assert.deepEqual(applied.map((r) => r.name), [M1, M2, M3]);
    },
  });
});

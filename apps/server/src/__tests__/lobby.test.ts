import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveCustomGameFile } from '../customGames.js';
import { createLobbyServer } from '../index.js';

test('server auth passcode protection, solo offline batch sync, custom games, and admin APIs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngl-server-test-'));
  const customDir = path.join(tmpDir, 'custom-games', 'demo-h5');
  fs.mkdirSync(customDir, { recursive: true });
  fs.writeFileSync(path.join(customDir, 'index.html'), '<!doctype html><html><body>Demo H5</body></html>');
  fs.writeFileSync(
    path.join(customDir, 'game.json'),
    JSON.stringify({ name: '测试挂载游戏', icon: '🕹️', category: 'solo', scoreDirection: 'higher', scoreUnit: '分' })
  );

  const handle = await createLobbyServer({
    port: 0,
    dataDir: tmpDir,
    accessPasscode: 'secret123',
    adminPasscode: 'boss999',
  });

  try {
    // 1. Health endpoint works publicly
    const healthRes = await handle.app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(healthRes.statusCode, 200);
    assert.equal(healthRes.json().ok, true);

    // 2. Protected API rejects without passcode unlock
    const blockedRes = await handle.app.inject({ method: 'GET', url: '/api/catalog' });
    assert.equal(blockedRes.statusCode, 401);

    // 3. Wrong passcode fails
    const badUnlock = await handle.app.inject({
      method: 'POST',
      url: '/api/auth/unlock',
      payload: { passcode: 'wrong' },
    });
    assert.equal(badUnlock.statusCode, 401);

    // 4. Correct passcode unlocks and returns token
    const goodUnlock = await handle.app.inject({
      method: 'POST',
      url: '/api/auth/unlock',
      payload: { passcode: 'secret123' },
    });
    assert.equal(goodUnlock.statusCode, 200);
    const unlockToken = goodUnlock.json().unlockToken as string;
    assert.ok(unlockToken.length > 10);

    // 5. Catalog exposes all 18 builtin games + mounted custom game
    const catRes = await handle.app.inject({
      method: 'GET',
      url: '/api/catalog',
      headers: { 'x-unlock-token': unlockToken },
    });
    assert.equal(catRes.statusCode, 200);
    const catJson = catRes.json();
    assert.equal(catJson.builtin.length, 18);
    assert.equal(catJson.custom.length, 1);
    assert.equal(catJson.custom[0].name, '测试挂载游戏');

    // 6. External custom H5 static file serving & traversal block
    const customHtmlRes = await handle.app.inject({
      method: 'GET',
      url: '/custom-games/demo-h5/index.html',
      headers: { 'x-unlock-token': unlockToken },
    });
    assert.equal(customHtmlRes.statusCode, 200);
    assert.match(customHtmlRes.body, /Demo H5/);

    const traversalRes = await handle.app.inject({
      method: 'GET',
      url: '/custom-games/demo-h5/%2e%2e/%2e%2e/lobby.db',
      headers: { 'x-unlock-token': unlockToken },
    });
    assert.equal(traversalRes.statusCode, 404);
    assert.equal(resolveCustomGameFile(path.join(tmpDir, 'custom-games'), 'demo-h5', '../../lobby.db'), null);

    // 7. Create player profile + idempotent offline batch score sync + leaderboard
    const profileRes = await handle.app.inject({
      method: 'POST',
      url: '/api/player/profile',
      headers: { 'x-unlock-token': unlockToken },
      payload: { nickname: '测试冠军', avatar: 'dragon' },
    });
    assert.equal(profileRes.statusCode, 200);
    const playerToken = profileRes.json().playerToken as string;

    const batchPayload = {
      items: [
        { clientRecordId: 'rec_1', gameId: 'game-2048', score: 2048, createdAt: Date.now() },
        { clientRecordId: 'rec_1', gameId: 'game-2048', score: 2048, createdAt: Date.now() },
        { clientRecordId: 'rec_2', gameId: 'game-2048', score: 4096, createdAt: Date.now() },
      ],
    };
    const batchRes = await handle.app.inject({
      method: 'POST',
      url: '/api/scores/solo/batch',
      headers: { 'x-unlock-token': unlockToken, 'x-player-token': playerToken },
      payload: batchPayload,
    });
    assert.equal(batchRes.statusCode, 200);

    const lbRes = await handle.app.inject({
      method: 'GET',
      url: '/api/leaderboard/game-2048?scope=all',
      headers: { 'x-unlock-token': unlockToken },
    });
    assert.equal(lbRes.statusCode, 200);
    const entries = lbRes.json().entries;
    assert.equal(entries.length, 1);
    assert.equal(entries[0].score, 4096);
    assert.equal(entries[0].nickname, '测试冠军');

    // 8. Admin unlock & word bank CRUD
    const adminFail = await handle.app.inject({
      method: 'GET',
      url: '/api/admin/words?type=draw',
      headers: { 'x-unlock-token': unlockToken },
    });
    assert.equal(adminFail.statusCode, 403);

    const adminUnlock = await handle.app.inject({
      method: 'POST',
      url: '/api/auth/admin/unlock',
      headers: { 'x-unlock-token': unlockToken },
      payload: { passcode: 'boss999' },
    });
    assert.equal(adminUnlock.statusCode, 200);
    const adminToken = adminUnlock.json().adminToken as string;

    const addWord = await handle.app.inject({
      method: 'POST',
      url: '/api/admin/words',
      headers: { 'x-unlock-token': unlockToken, 'x-admin-token': adminToken },
      payload: { bankType: 'draw', category: '熟人', primaryText: '家庭NAS' },
    });
    assert.equal(addWord.statusCode, 200);
    const wordId = addWord.json().item.id;
    const delWord = await handle.app.inject({
      method: 'DELETE',
      url: `/api/admin/words/${wordId}`,
      headers: { 'x-unlock-token': unlockToken, 'x-admin-token': adminToken },
    });
    assert.equal(delWord.statusCode, 200);
    assert.equal(delWord.json().ok, true);

    // 9. Verify built PWA assets are served when web/dist exists
    const manifestRes = await handle.app.inject({ method: 'GET', url: '/manifest.webmanifest' });
    assert.equal(manifestRes.statusCode, 200);
    assert.match(manifestRes.body, /NAS/);

    const swRes = await handle.app.inject({ method: 'GET', url: '/sw.js' });
    assert.equal(swRes.statusCode, 200);
    assert.match(String(swRes.headers['cache-control'] || ''), /no-cache/);

    const chunksRes = await handle.app.inject({ method: 'GET', url: '/game-chunks.json' });
    assert.equal(chunksRes.statusCode, 200);
    assert.equal(Object.keys(chunksRes.json().games).length, 18);
  } finally {
    await handle.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('live Socket.IO passcode enforcement and 2-player room match flow', async () => {
  const { io: ioClient } = await import('socket.io-client');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngl-ws-test-'));
  const handle = await createLobbyServer({
    port: 0,
    dataDir: tmpDir,
    accessPasscode: 'roompass',
  });

  try {
    const address = await handle.app.listen({ port: 0, host: '127.0.0.1' });

    const unlockRes = await fetch(`${address}/api/auth/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'roompass' }),
    });
    const { unlockToken } = (await unlockRes.json()) as { unlockToken: string };

    const createProfile = async (nickname: string) => {
      const res = await fetch(`${address}/api/player/profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-unlock-token': unlockToken },
        body: JSON.stringify({ nickname, avatar: 'cat' }),
      });
      return (await res.json()) as { playerToken: string; player: { id: string } };
    };

    const p1 = await createProfile('一号玩家');
    const p2 = await createProfile('二号玩家');

    // Socket without unlock token must be rejected
    await assert.rejects(
      new Promise<void>((resolve, reject) => {
        const bad = ioClient(address, {
          transports: ['websocket'],
          reconnection: false,
          auth: { playerToken: p1.playerToken },
        });
        bad.on('connect', () => {
          bad.close();
          resolve();
        });
        bad.on('connect_error', (err) => {
          bad.close();
          reject(err);
        });
      }),
      /PASSCODE_REQUIRED/
    );

    const connectPlayer = (playerToken: string) =>
      new Promise<ReturnType<typeof ioClient>>((resolve, reject) => {
        const s = ioClient(address, {
          transports: ['websocket'],
          reconnection: false,
          auth: { unlockToken, playerToken },
        });
        s.on('connect', () => resolve(s));
        s.on('connect_error', reject);
      });

    const s1 = await connectPlayer(p1.playerToken);
    const s2 = await connectPlayer(p2.playerToken);

    try {
      const emitAck = <T = any>(sock: ReturnType<typeof ioClient>, ev: string, payload?: unknown) =>
        new Promise<T>((resolve) => {
          if (payload === undefined) sock.emit(ev, resolve);
          else sock.emit(ev, payload, resolve);
        });

      const created = await emitAck<{ ok: boolean; room: { code: string } }>(s1, 'room:create', {
        gameId: 'tictactoe',
        isPublic: true,
      });
      assert.equal(created.ok, true);
      const code = created.room.code;

      const joined = await emitAck<{ ok: boolean }>(s2, 'room:join', { code });
      assert.equal(joined.ok, true);

      assert.equal((await emitAck<{ ok: boolean }>(s2, 'room:ready')).ok, true);
      assert.equal((await emitAck<{ ok: boolean }>(s1, 'room:start')).ok, true);

      // Play 3x3 Tic-Tac-Toe to win for p1: X(0), O(3), X(1), O(4), X(2) -> X wins!
      assert.equal((await emitAck<{ ok: boolean }>(s1, 'game:action', { type: 'place', index: 0 })).ok, true);
      assert.equal((await emitAck<{ ok: boolean }>(s2, 'game:action', { type: 'place', index: 3 })).ok, true);
      assert.equal((await emitAck<{ ok: boolean }>(s1, 'game:action', { type: 'place', index: 1 })).ok, true);
      assert.equal((await emitAck<{ ok: boolean }>(s2, 'game:action', { type: 'place', index: 4 })).ok, true);
      assert.equal((await emitAck<{ ok: boolean }>(s1, 'game:action', { type: 'place', index: 2 })).ok, true);

      const matchesRes = await fetch(`${address}/api/matches`, {
        headers: { 'x-unlock-token': unlockToken },
      });
      const { matches } = (await matchesRes.json()) as { matches: Array<{ gameId: string; winnerIds: string[] }> };
      assert.equal(matches.length, 1);
      assert.equal(matches[0].gameId, 'tictactoe');
      assert.deepEqual(matches[0].winnerIds, [p1.player.id]);
    } finally {
      s1.close();
      s2.close();
    }
  } finally {
    await handle.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('standalone JSON storage driver persists players, scores, and word banks (Android mode)', async () => {
  const prevDriver = process.env.STORAGE_DRIVER;
  process.env.STORAGE_DRIVER = 'json';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngl-json-db-'));

  try {
    const h1 = await createLobbyServer({
      port: 0,
      dataDir: tmpDir,
      accessPasscode: '',
      runtimeMode: 'android',
    });
    assert.equal(h1.db.driver, 'json');

    const { player, token } = h1.db.createOrUpdatePlayer({ nickname: '手机房主', avatar: 'panda' });
    h1.db.submitSoloScore({ clientRecordId: 'm1', gameId: 'game-2048', player, score: 8192 });
    h1.db.addWord({ bankType: 'draw', category: '手机端', primaryText: '热气球派对' });
    await h1.close();

    // Reopen and verify persistence
    const h2 = await createLobbyServer({
      port: 0,
      dataDir: tmpDir,
      accessPasscode: '',
      runtimeMode: 'android',
    });
    try {
      const loaded = h2.db.getPlayerByToken(token);
      assert.equal(loaded?.nickname, '手机房主');
      const lb = h2.db.getSoloLeaderboard({ gameId: 'game-2048', scope: 'all', direction: 'higher' });
      assert.equal(lb[0]?.score, 8192);
      assert.ok(h2.db.listWords('draw').some((w) => w.primaryText === '热气球派对'));
    } finally {
      await h2.close();
    }
  } finally {
    if (prevDriver === undefined) delete process.env.STORAGE_DRIVER;
    else process.env.STORAGE_DRIVER = prevDriver;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

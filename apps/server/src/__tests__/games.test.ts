import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GAME_CATALOG, type BuiltinGameId, type RoomSeat } from '@nas-lobby/shared';
import { LobbyDatabase } from '../db.js';
import { registerAllBuiltinGames } from '../games/registerAll.js';
import { getGamePlugin, listRegisteredGameIds } from '../games/registry.js';

function makeSeats(count: number, bots = 0): RoomSeat[] {
  const seats: RoomSeat[] = [];
  for (let i = 0; i < count; i++) {
    const isBot = i >= count - bots;
    seats.push({
      playerId: isBot ? `bot_${i}` : `p_${i}`,
      nickname: isBot ? `AI_${i}` : `玩家_${i}`,
      avatar: 'fox',
      isBot,
      isHost: i === 0,
      ready: true,
      connected: true,
      seatIndex: i,
    });
  }
  return seats;
}

test('all 15 multiplayer built-in games are registered and match catalog', () => {
  registerAllBuiltinGames();
  const multiplayerIds = GAME_CATALOG.filter((g) => g.syncMode !== 'solo').map((g) => g.id);
  const registered = listRegisteredGameIds();
  assert.equal(multiplayerIds.length, 15);
  assert.equal(registered.length, 15);
  for (const id of multiplayerIds) {
    assert.ok(getGamePlugin(id), `missing plugin for ${id}`);
  }
});

test('every multiplayer plugin initializes cleanly and enforces private state isolation', () => {
  registerAllBuiltinGames();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngl-games-test-'));
  const db = new LobbyDatabase(path.join(tmpDir, 'test.db'));

  try {
    const multiplayerCatalog = GAME_CATALOG.filter((g) => g.syncMode !== 'solo');
    for (const manifest of multiplayerCatalog) {
      const plugin = getGamePlugin(manifest.id as BuiltinGameId);
      assert.ok(plugin, `plugin ${manifest.id} must exist`);

      const playerCount = Math.max(manifest.minPlayers, manifest.id === 'werewolf' ? 6 : manifest.minPlayers);
      const seats = makeSeats(playerCount, manifest.supportsBots ? 1 : 0);
      const options: Record<string, string | number | boolean> = {};
      for (const opt of manifest.options) options[opt.key] = opt.defaultValue;

      const ctx = {
        roomCode: '1234',
        players: seats,
        options,
        db,
        now: Date.now(),
      };

      const state = plugin.createInitialState(ctx);
      assert.ok(state && typeof state === 'object', `${manifest.id} state must be object`);

      const p0View = plugin.getStateForPlayer(state, seats[0].playerId, ctx) as Record<string, unknown>;
      const specView = plugin.getStateForPlayer(state, null, ctx) as Record<string, unknown>;
      assert.ok(p0View, `${manifest.id} p0 view must exist`);
      assert.ok(specView, `${manifest.id} spectator view must exist`);

      // Verify strict private state isolation for secret-information games
      if (manifest.id === 'uno' || manifest.id === 'doudizhu') {
        assert.ok(Array.isArray(p0View.myHand) && (p0View.myHand as unknown[]).length > 0, `${manifest.id} player should see own hand`);
        assert.deepEqual(specView.myHand, [], `${manifest.id} spectator must not see private hand`);
      }
      if (manifest.id === 'undercover') {
        assert.equal(specView.myWord, null, 'undercover spectator must not see secret word');
      }
      if (manifest.id === 'werewolf') {
        assert.equal(specView.privateInfo, null, 'werewolf spectator must not see privateInfo');
        assert.ok(p0View.privateInfo && typeof p0View.privateInfo === 'object', 'werewolf player must receive own privateInfo');
      }

      // Tick smoke test for timed/realtime games
      if (plugin.onTick) {
        plugin.onTick(state, plugin.tickMs ?? 50, { ...ctx, now: ctx.now + (plugin.tickMs ?? 50) });
      }
    }
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

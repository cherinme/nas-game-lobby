import type { BuiltinGameId } from '@nas-lobby/shared';
import type { ServerGamePlugin } from './types.js';

const plugins = new Map<BuiltinGameId, ServerGamePlugin<any>>();

export function registerGamePlugin(plugin: ServerGamePlugin<any>): void {
  plugins.set(plugin.id, plugin);
}

export function getGamePlugin(gameId: BuiltinGameId): ServerGamePlugin<any> | undefined {
  return plugins.get(gameId);
}

export function listRegisteredGameIds(): BuiltinGameId[] {
  return Array.from(plugins.keys());
}

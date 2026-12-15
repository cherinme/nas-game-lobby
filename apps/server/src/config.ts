import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  customGamesDir: string;
  webDistDir?: string;
  dbPath: string;
  accessPasscode: string;
  adminPasscode: string;
  sessionSecret: string;
  roomIdleTimeoutMs: number;
  reconnectGraceMs: number;
  appVersion: string;
  runtimeMode: 'docker' | 'android';
}

function loadOrCreateSecret(dataDir: string, envSecret?: string): string {
  if (envSecret && envSecret.trim().length >= 16) {
    return envSecret.trim();
  }
  const secretFile = path.join(dataDir, '.secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
  } catch {
    // ignore read error and regenerate
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
  } catch {
    // fallback in-memory only
  }
  return generated;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const dataDir = path.resolve(overrides.dataDir ?? process.env.DATA_DIR ?? './data');
  fs.mkdirSync(dataDir, { recursive: true });
  const customGamesDir = path.join(dataDir, 'custom-games');
  fs.mkdirSync(customGamesDir, { recursive: true });

  const port = overrides.port ?? Number(process.env.PORT ?? 3000);
  const accessPasscode = (overrides.accessPasscode ?? process.env.ACCESS_PASSCODE ?? '').trim();
  const adminPasscode = (overrides.adminPasscode ?? process.env.ADMIN_PASSCODE ?? '').trim();
  const sessionSecret = loadOrCreateSecret(dataDir, overrides.sessionSecret ?? process.env.SESSION_SECRET);
  const idleMinutes = Number(process.env.ROOM_IDLE_TIMEOUT_MINUTES ?? 30);

  return {
    port: Number.isFinite(port) && port > 0 ? port : 3000,
    host: overrides.host ?? process.env.HOST ?? '0.0.0.0',
    dataDir,
    customGamesDir,
    webDistDir: overrides.webDistDir ?? (process.env.WEB_DIST_DIR ? path.resolve(process.env.WEB_DIST_DIR) : undefined),
    dbPath: overrides.dbPath ?? path.join(dataDir, 'lobby.db'),
    accessPasscode,
    adminPasscode,
    sessionSecret,
    roomIdleTimeoutMs: overrides.roomIdleTimeoutMs ?? Math.max(5, idleMinutes) * 60_000,
    reconnectGraceMs: overrides.reconnectGraceMs ?? 90_000,
    appVersion: '1.0.0',
    runtimeMode: overrides.runtimeMode ?? (process.env.RUNTIME_MODE === 'android' ? 'android' : 'docker'),
  };
}

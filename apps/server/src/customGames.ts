import fs from 'node:fs';
import path from 'node:path';
import type { CustomGameManifest, GameCategory } from '@nas-lobby/shared';

const VALID_CATEGORIES = new Set<GameCategory>(['board', 'party', 'realtime', 'solo']);

export function ensureCustomGamesReadme(customGamesDir: string): void {
  const readmePath = path.join(customGamesDir, 'README.txt');
  if (fs.existsSync(readmePath)) return;
  const text = `NAS 游戏大厅 · 外置 HTML5 小游戏热挂载目录
========================================
把任意纯前端 HTML5 小游戏文件夹直接放到当前目录下，大厅会自动扫描并展示！

目录结构示例：
  /data/custom-games/my-flappy/
    ├── index.html          （必需：游戏入口页面）
    ├── game.json           （可选：元数据配置）
    └── ...其他静态资源

game.json 示例：
{
  "name": "像素飞鸟",
  "icon": "🐦",
  "summary": "外置挂载的经典休闲小游戏",
  "category": "solo",
  "scoreDirection": "higher",
  "scoreUnit": "分"
}

向大厅排行榜上报分数（可选）：
在你的小游戏 JS 中调用：
  window.parent.postMessage({ type: 'NGL_SUBMIT_SCORE', score: 128 }, '*');
`;
  try {
    fs.writeFileSync(readmePath, text, 'utf8');
  } catch {
    // ignore
  }
}

export function scanCustomGames(customGamesDir: string): CustomGameManifest[] {
  if (!fs.existsSync(customGamesDir)) return [];
  const entries = fs.readdirSync(customGamesDir, { withFileTypes: true });
  const games: CustomGameManifest[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const slug = entry.name;
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(slug)) continue;
    const dirPath = path.join(customGamesDir, slug);
    const indexPath = path.join(dirPath, 'index.html');
    if (!fs.existsSync(indexPath)) continue;

    let meta: Partial<CustomGameManifest> = {};
    const metaPath = path.join(dirPath, 'game.json');
    if (fs.existsSync(metaPath)) {
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<CustomGameManifest>;
      } catch {
        // ignore invalid json and use defaults
      }
    }

    const category: GameCategory =
      meta.category && VALID_CATEGORIES.has(meta.category) ? meta.category : 'solo';

    games.push({
      id: `custom:${slug}`,
      slug,
      name: (meta.name || slug).slice(0, 32),
      icon: (meta.icon || '🕹️').slice(0, 8),
      summary: (meta.summary || 'NAS 外置挂载 HTML5 小游戏').slice(0, 120),
      category,
      entryUrl: `/custom-games/${encodeURIComponent(slug)}/index.html`,
      scoreDirection: meta.scoreDirection === 'lower' ? 'lower' : 'higher',
      scoreUnit: (meta.scoreUnit || '分').slice(0, 8),
    });
  }

  return games.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

export function resolveCustomGameFile(customGamesDir: string, slug: string, relPath: string): string | null {
  if (!/^[a-zA-Z0-9_-]{1,48}$/.test(slug)) return null;
  const gameRoot = path.resolve(customGamesDir, slug);
  const cleaned = (relPath || 'index.html').replace(/^\/+/, '');
  const fullPath = path.resolve(gameRoot, cleaned || 'index.html');
  if (fullPath !== gameRoot && !fullPath.startsWith(gameRoot + path.sep)) {
    return null;
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return null;
  }
  return fullPath;
}

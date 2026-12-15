// Dedicated multi-voice Web Audio procedural BGM engine
// 19 distinct, offline-ready musical tracks (Lobby + all 18 games + Custom H5 fallback)
// Uses lookahead scheduling on AudioContext.currentTime for jitter-free playback alongside 60fps Canvas games.

import type { BuiltinGameId } from '@nas-lobby/shared';

export type BgmTrackId = BuiltinGameId | 'lobby' | 'custom';

type VoiceKind = 'pluck' | 'bell' | 'lead' | 'chip' | 'pad' | 'bass';
type DrumKind = 'kick' | 'hat' | 'wood';

interface TrackComposition {
  title: string;
  bpm: number; // 16th-note grid = 4 steps per beat
  steps: number; // loop length in 16th notes (typically 32 or 64)
  melodyVoice: VoiceKind;
  arpVoice: VoiceKind;
  bassVoice: VoiceKind;
  melody: Array<number | null>; // MIDI note numbers (null = rest)
  arp: Array<number | null>; // chord / arpeggio accompaniment
  bass: Array<number | null>; // bassline
  drums?: Array<DrumKind | null>;
  melodyGain?: number;
  arpGain?: number;
  bassGain?: number;
  drumGain?: number;
}

// MIDI note helper constants for readable compositions
const _ = null;

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Each composition uses a 32-step (2 bars of 16th notes) or 64-step (4 bars) loop with distinct harmony, scale, timbre, and groove.
const TRACKS: Record<BgmTrackId, TrackComposition> = {
  // 大厅：温暖 Lo-Fi 休闲街机酒廊 (C大调七和弦)
  lobby: {
    title: '大厅 · 星光酒廊',
    bpm: 96,
    steps: 32,
    melodyVoice: 'bell',
    arpVoice: 'pad',
    bassVoice: 'bass',
    melodyGain: 0.14,
    arpGain: 0.08,
    bassGain: 0.14,
    drumGain: 0.07,
    melody: [
      76, _, _, 79, 83, _, 79, _, 76, _, 74, _, 72, _, _, _,
      77, _, _, 81, 84, _, 81, _, 79, _, 76, _, 74, _, _, _,
    ],
    arp: [
      60, _, 64, _, 67, _, 71, _, 57, _, 60, _, 64, _, 67, _,
      65, _, 69, _, 72, _, 76, _, 67, _, 71, _, 74, _, 79, _,
    ],
    bass: [
      48, _, _, _, _, _, 48, _, 45, _, _, _, _, _, 45, _,
      41, _, _, _, _, _, 41, _, 43, _, _, _, 43, _, _, _,
    ],
    drums: [
      'kick', _, _, _, 'hat', _, _, _, 'kick', _, 'hat', _, 'wood', _, _, _,
      'kick', _, _, _, 'hat', _, _, _, 'kick', _, 'hat', _, 'wood', _, 'hat', _,
    ],
  },

  // 1. 五子棋：国风古筝五声雅韵 (D 宫五声 D-E-F#-A-B)
  gomoku: {
    title: '五子棋 · 古筝雅韵',
    bpm: 84,
    steps: 32,
    melodyVoice: 'pluck',
    arpVoice: 'pluck',
    bassVoice: 'pad',
    melodyGain: 0.18,
    arpGain: 0.09,
    bassGain: 0.12,
    drumGain: 0.06,
    melody: [
      74, _, _, 76, 78, _, 81, _, 78, _, 76, _, 74, _, _, _,
      81, _, 83, _, 86, _, 83, _, 81, _, 78, _, 76, _, 74, _,
    ],
    arp: [
      62, _, 66, _, 69, _, _, _, 59, _, 62, _, 66, _, _, _,
      64, _, 69, _, 71, _, _, _, 62, _, 66, _, 69, _, _, _,
    ],
    bass: [
      50, _, _, _, _, _, _, _, 47, _, _, _, _, _, _, _,
      45, _, _, _, _, _, _, _, 50, _, _, _, _, _, _, _,
    ],
    drums: [
      'wood', _, _, _, _, _, _, _, 'wood', _, _, _, _, _, _, _,
      'wood', _, _, _, _, _, _, _, 'wood', _, _, _, 'wood', _, _, _,
    ],
  },

  // 2. 井字棋：清脆明快八音盒 (G 大调)
  tictactoe: {
    title: '井字棋 · 糖果八音盒',
    bpm: 112,
    steps: 32,
    melodyVoice: 'bell',
    arpVoice: 'pluck',
    bassVoice: 'bass',
    melodyGain: 0.15,
    arpGain: 0.08,
    bassGain: 0.11,
    drumGain: 0.05,
    melody: [
      79, _, 83, _, 86, _, 83, _, 81, _, 79, _, 78, _, _, _,
      76, _, 79, _, 84, _, 83, _, 81, _, 78, _, 79, _, _, _,
    ],
    arp: [
      67, _, 71, _, 74, _, 71, _, 69, _, 72, _, 74, _, 72, _,
      64, _, 67, _, 72, _, 67, _, 62, _, 66, _, 69, _, 66, _,
    ],
    bass: [
      55, _, _, _, 55, _, _, _, 50, _, _, _, 50, _, _, _,
      48, _, _, _, 48, _, _, _, 50, _, _, _, 55, _, _, _,
    ],
    drums: [
      'wood', _, 'hat', _, 'wood', _, 'hat', _, 'wood', _, 'hat', _, 'wood', _, 'hat', _,
      'wood', _, 'hat', _, 'wood', _, 'hat', _, 'wood', _, 'hat', _, 'wood', _, _, _,
    ],
  },

  // 3. 翻翻棋（暗棋）：竹林暗弈微悬疑 (A 羽五声 A-C-D-E-G)
  'flip-chess': {
    title: '翻翻棋 · 竹林暗弈',
    bpm: 94,
    steps: 32,
    melodyVoice: 'pluck',
    arpVoice: 'bell',
    bassVoice: 'bass',
    melodyGain: 0.17,
    arpGain: 0.08,
    bassGain: 0.13,
    drumGain: 0.08,
    melody: [
      69, _, _, 72, 74, _, 76, _, 74, _, 72, _, 69, _, _, _,
      76, _, 79, _, 81, _, 79, _, 76, _, 74, _, 72, _, 69, _,
    ],
    arp: [
      57, _, _, 64, _, _, 60, _, 62, _, _, 67, _, _, 64, _,
      57, _, _, 64, _, _, 67, _, 64, _, _, 62, _, _, 60, _,
    ],
    bass: [
      45, _, _, _, 45, _, _, _, 43, _, _, _, 43, _, _, _,
      41, _, _, _, 43, _, _, _, 45, _, _, _, 40, _, _, _,
    ],
    drums: [
      'kick', _, _, _, 'wood', _, 'hat', _, 'kick', _, _, _, 'wood', _, _, _,
      'kick', _, _, 'wood', _, _, 'hat', _, 'kick', _, 'wood', _, 'wood', _, _, _,
    ],
  },

  // 4. 飞行棋：晴空航线欢快进行曲 (F 大调)
  ludo: {
    title: '飞行棋 · 晴空起飞',
    bpm: 122,
    steps: 32,
    melodyVoice: 'lead',
    arpVoice: 'pluck',
    bassVoice: 'bass',
    melodyGain: 0.14,
    arpGain: 0.09,
    bassGain: 0.14,
    drumGain: 0.09,
    melody: [
      77, _, 81, _, 84, _, 81, _, 82, _, 81, _, 79, _, _, _,
      79, _, 82, _, 86, _, 84, _, 81, _, 79, _, 77, _, _, _,
    ],
    arp: [
      65, 69, 72, _, 65, 69, 72, _, 67, 70, 74, _, 67, 70, 74, _,
      60, 64, 67, _, 60, 64, 67, _, 65, 69, 72, _, 65, 69, 72, _,
    ],
    bass: [
      53, _, _, _, 48, _, _, _, 55, _, _, _, 50, _, _, _,
      48, _, _, _, 52, _, _, _, 53, _, _, _, 48, _, 53, _,
    ],
    drums: [
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', _, 'hat', _, 'wood', _, 'hat', _,
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', _, 'wood', _, 'kick', _, 'hat', _,
    ],
  },

  // 5. 中国象棋：楚河汉界古琴战鼓 (E 羽五声 E-G-A-B-D)
  xiangqi: {
    title: '中国象棋 · 楚河战鼓',
    bpm: 88,
    steps: 32,
    melodyVoice: 'pluck',
    arpVoice: 'pad',
    bassVoice: 'bass',
    melodyGain: 0.18,
    arpGain: 0.09,
    bassGain: 0.16,
    drumGain: 0.11,
    melody: [
      76, _, _, 79, 81, _, _, 79, 76, _, 74, _, 71, _, _, _,
      74, _, 76, _, 79, _, 83, _, 81, _, 79, _, 76, _, _, _,
    ],
    arp: [
      64, _, _, _, 67, _, _, _, 62, _, _, _, 59, _, _, _,
      60, _, _, _, 62, _, _, _, 64, _, _, _, 59, _, _, _,
    ],
    bass: [
      40, _, _, _, _, _, 40, _, 43, _, _, _, 47, _, _, _,
      45, _, _, _, 43, _, _, _, 40, _, _, _, 40, _, 47, _,
    ],
    drums: [
      'kick', _, _, _, _, _, 'wood', _, 'kick', _, _, _, 'wood', _, _, _,
      'kick', _, _, _, 'kick', _, 'wood', _, 'kick', _, 'wood', _, 'kick', _, _, _,
    ],
  },

  // 6. UNO：拉丁派对马林巴切分律动 (C 大调)
  uno: {
    title: 'UNO · 彩虹派对',
    bpm: 124,
    steps: 32,
    melodyVoice: 'pluck',
    arpVoice: 'bell',
    bassVoice: 'bass',
    melodyGain: 0.17,
    arpGain: 0.09,
    bassGain: 0.14,
    drumGain: 0.09,
    melody: [
      72, _, _, 76, _, 79, _, 81, _, 79, _, 76, 74, _, _, _,
      77, _, _, 81, _, 79, _, 76, _, 74, _, 72, 74, _, 76, _,
    ],
    arp: [
      60, _, 67, _, 64, _, 67, _, 62, _, 69, _, 65, _, 69, _,
      65, _, 72, _, 67, _, 71, _, 64, _, 67, _, 62, _, 67, _,
    ],
    bass: [
      48, _, _, 48, _, _, 55, _, 50, _, _, 50, _, _, 55, _,
      53, _, _, 53, _, _, 55, _, 48, _, _, 52, _, _, 55, _,
    ],
    drums: [
      'kick', _, 'hat', 'wood', _, 'hat', 'kick', _, 'wood', _, 'hat', _, 'kick', _, 'wood', 'hat',
      'kick', _, 'hat', 'wood', _, 'hat', 'kick', _, 'wood', _, 'hat', 'kick', _, 'wood', 'hat', _,
    ],
  },

  // 7. 欢乐斗地主：俏皮牌桌欢快调 (C 宫五声明快跳跃)
  doudizhu: {
    title: '斗地主 · 欢乐牌桌',
    bpm: 126,
    steps: 32,
    melodyVoice: 'pluck',
    arpVoice: 'lead',
    bassVoice: 'bass',
    melodyGain: 0.17,
    arpGain: 0.08,
    bassGain: 0.15,
    drumGain: 0.09,
    melody: [
      72, 74, 76, _, 79, _, 76, _, 81, _, 79, 76, 74, _, _, _,
      79, 81, 84, _, 81, _, 79, _, 76, 74, 72, _, 74, _, 72, _,
    ],
    arp: [
      60, _, 64, _, 67, _, 64, _, 62, _, 67, _, 69, _, 67, _,
      65, _, 69, _, 67, _, 64, _, 62, _, 67, _, 60, _, 67, _,
    ],
    bass: [
      48, _, 55, _, 48, _, 55, _, 50, _, 55, _, 50, _, 55, _,
      53, _, 57, _, 55, _, 52, _, 50, _, 55, _, 48, _, 55, _,
    ],
    drums: [
      'kick', _, 'wood', _, 'kick', _, 'wood', 'hat', 'kick', _, 'wood', _, 'kick', _, 'wood', _,
      'kick', _, 'wood', _, 'kick', _, 'wood', 'hat', 'kick', 'wood', 'kick', _, 'wood', _, _, _,
    ],
  },

  // 8. 你画我猜：涂鸦工作室轻快拨弦 (Bb 大调)
  'draw-guess': {
    title: '你画我猜 · 灵感画室',
    bpm: 116,
    steps: 32,
    melodyVoice: 'bell',
    arpVoice: 'pluck',
    bassVoice: 'bass',
    melodyGain: 0.15,
    arpGain: 0.09,
    bassGain: 0.13,
    drumGain: 0.07,
    melody: [
      70, _, 74, _, 77, _, 74, 77, 79, _, 77, _, 74, _, _, _,
      75, _, 79, _, 82, _, 79, _, 77, _, 74, _, 72, _, 70, _,
    ],
    arp: [
      58, _, 62, _, 65, _, 62, _, 60, _, 63, _, 67, _, 63, _,
      63, _, 67, _, 70, _, 67, _, 65, _, 69, _, 72, _, 65, _,
    ],
    bass: [
      46, _, _, _, 53, _, _, _, 48, _, _, _, 55, _, _, _,
      51, _, _, _, 51, _, _, _, 53, _, _, _, 46, _, _, _,
    ],
    drums: [
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', _, 'hat', _, 'wood', _, 'hat', _,
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', _, 'hat', _, 'wood', _, _, _,
    ],
  },

  // 9. 谁是卧底：神秘侦探轻爵士 (D 小调)
  undercover: {
    title: '谁是卧底 · 暗夜侦探',
    bpm: 102,
    steps: 32,
    melodyVoice: 'pluck',
    arpVoice: 'pad',
    bassVoice: 'bass',
    melodyGain: 0.15,
    arpGain: 0.08,
    bassGain: 0.16,
    drumGain: 0.08,
    melody: [
      74, _, _, 77, _, 80, 81, _, 77, _, 74, _, 73, _, _, _,
      74, _, _, 76, _, 77, _, 81, _, 79, _, 76, 74, _, _, _,
    ],
    arp: [
      62, _, _, _, 65, _, _, _, 61, _, _, _, 64, _, _, _,
      62, _, _, _, 67, _, _, _, 64, _, _, _, 62, _, _, _,
    ],
    bass: [
      50, _, _, 53, _, _, 57, _, 55, _, _, 52, _, _, 49, _,
      50, _, _, 53, _, _, 55, _, 57, _, _, 52, _, _, 50, _,
    ],
    drums: [
      'kick', _, 'hat', _, _, 'hat', 'wood', _, 'kick', _, 'hat', _, _, 'hat', 'wood', _,
      'kick', _, 'hat', _, _, 'hat', 'wood', _, 'kick', _, 'hat', 'wood', _, 'hat', _, _,
    ],
  },

  // 10. 狼人杀：月夜庄园哥特悬疑 (C 小调慢板)
  werewolf: {
    title: '狼人杀 · 月夜迷雾',
    bpm: 76,
    steps: 32,
    melodyVoice: 'bell',
    arpVoice: 'pad',
    bassVoice: 'pad',
    melodyGain: 0.14,
    arpGain: 0.11,
    bassGain: 0.15,
    drumGain: 0.05,
    melody: [
      72, _, _, _, 75, _, _, _, 79, _, _, 78, 79, _, _, _,
      75, _, _, _, 74, _, _, _, 71, _, _, _, 72, _, _, _,
    ],
    arp: [
      60, _, _, _, 63, _, _, _, 56, _, _, _, 60, _, _, _,
      58, _, _, _, 62, _, _, _, 55, _, _, _, 59, _, _, _,
    ],
    bass: [
      48, _, _, _, _, _, _, _, 44, _, _, _, _, _, _, _,
      46, _, _, _, _, _, _, _, 43, _, _, _, _, _, _, _,
    ],
    drums: [
      'kick', _, _, _, _, _, _, _, _, _, _, _, 'wood', _, _, _,
      'kick', _, _, _, _, _, _, _, _, _, _, _, 'wood', _, _, _,
    ],
  },

  // 11. 抢答竞猜：综艺抢答动感电音 (A 小调)
  'quiz-rush': {
    title: '抢答竞猜 · 脑力风暴',
    bpm: 130,
    steps: 32,
    melodyVoice: 'lead',
    arpVoice: 'chip',
    bassVoice: 'bass',
    melodyGain: 0.13,
    arpGain: 0.07,
    bassGain: 0.15,
    drumGain: 0.10,
    melody: [
      69, _, 72, _, 76, _, 72, _, 74, _, 76, _, 79, _, _, _,
      81, _, 79, _, 76, _, 74, _, 72, _, 76, _, 69, _, _, _,
    ],
    arp: [
      57, 60, 64, 60, 57, 60, 64, 60, 55, 59, 62, 59, 55, 59, 62, 59,
      53, 57, 60, 57, 53, 57, 60, 57, 52, 56, 59, 56, 52, 56, 59, 56,
    ],
    bass: [
      45, _, 45, _, 45, _, 45, _, 43, _, 43, _, 43, _, 43, _,
      41, _, 41, _, 41, _, 41, _, 40, _, 40, _, 40, _, 43, _,
    ],
    drums: [
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', _, 'hat', _, 'wood', _, 'hat', _,
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', 'kick', 'hat', _, 'wood', _, 'hat', _,
    ],
  },

  // 12. 贪吃蛇大作战：霓虹电音竞技场 (E 小调)
  'snake-arena': {
    title: '贪吃蛇 · 霓虹竞技场',
    bpm: 128,
    steps: 32,
    melodyVoice: 'lead',
    arpVoice: 'pluck',
    bassVoice: 'bass',
    melodyGain: 0.13,
    arpGain: 0.08,
    bassGain: 0.16,
    drumGain: 0.10,
    melody: [
      76, _, 79, _, 83, _, 79, _, 78, _, 76, _, 74, _, 76, _,
      79, _, 83, _, 86, _, 83, _, 81, _, 79, _, 76, _, _, _,
    ],
    arp: [
      64, 67, 71, 67, 64, 67, 71, 67, 62, 66, 69, 66, 62, 66, 69, 66,
      60, 64, 67, 64, 60, 64, 67, 64, 59, 62, 66, 62, 59, 62, 66, 62,
    ],
    bass: [
      40, _, 52, _, 40, _, 52, _, 38, _, 50, _, 38, _, 50, _,
      36, _, 48, _, 36, _, 48, _, 35, _, 47, _, 38, _, 47, _,
    ],
    drums: [
      'kick', _, 'hat', _, 'kick', _, 'hat', _, 'kick', _, 'hat', _, 'kick', _, 'hat', _,
      'kick', _, 'hat', _, 'kick', _, 'hat', _, 'kick', _, 'hat', _, 'kick', 'wood', 'hat', _,
    ],
  },

  // 13. 双人桌面冰球：赛博冰场 Synthwave (F# 小调)
  'air-hockey': {
    title: '桌面冰球 · 赛博冰场',
    bpm: 132,
    steps: 32,
    melodyVoice: 'lead',
    arpVoice: 'bell',
    bassVoice: 'bass',
    melodyGain: 0.13,
    arpGain: 0.08,
    bassGain: 0.15,
    drumGain: 0.10,
    melody: [
      78, _, 81, _, 85, _, 81, _, 83, _, 81, _, 78, _, _, _,
      76, _, 80, _, 83, _, 80, _, 81, _, 78, _, 76, _, 78, _,
    ],
    arp: [
      66, 69, 73, 69, 66, 69, 73, 69, 62, 66, 69, 66, 62, 66, 69, 66,
      64, 68, 71, 68, 64, 68, 71, 68, 61, 64, 68, 64, 61, 64, 68, 64,
    ],
    bass: [
      42, _, 42, _, 42, _, 42, _, 38, _, 38, _, 38, _, 38, _,
      40, _, 40, _, 40, _, 40, _, 37, _, 37, _, 40, _, 42, _,
    ],
    drums: [
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', _, 'hat', _, 'wood', _, 'hat', _,
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', _, 'hat', 'wood', 'kick', _, 'hat', _,
    ],
  },

  // 14. 反应力 PK：神经脉冲极速电音 (G 小调)
  'reaction-pk': {
    title: '反应力PK · 极速脉冲',
    bpm: 136,
    steps: 32,
    melodyVoice: 'chip',
    arpVoice: 'pluck',
    bassVoice: 'bass',
    melodyGain: 0.11,
    arpGain: 0.08,
    bassGain: 0.15,
    drumGain: 0.10,
    melody: [
      79, _, 82, _, 86, _, _, 82, 84, _, 82, _, 79, _, _, _,
      77, _, 81, _, 84, _, _, 81, 82, _, 79, _, 77, _, 79, _,
    ],
    arp: [
      67, _, 70, _, 74, _, 70, _, 63, _, 67, _, 70, _, 67, _,
      65, _, 69, _, 72, _, 69, _, 62, _, 66, _, 69, _, 66, _,
    ],
    bass: [
      43, _, 43, _, 55, _, 43, _, 39, _, 39, _, 51, _, 39, _,
      41, _, 41, _, 53, _, 41, _, 38, _, 38, _, 50, _, 41, _,
    ],
    drums: [
      'kick', _, 'hat', _, 'kick', _, 'wood', _, 'kick', _, 'hat', _, 'kick', _, 'wood', _,
      'kick', _, 'hat', _, 'kick', _, 'wood', _, 'kick', 'hat', 'kick', _, 'wood', _, 'hat', _,
    ],
  },

  // 15. 坦克大战：复古 8-bit 像素战地进行曲 (C 小调)
  'tank-battle': {
    title: '坦克大战 · 像素战地',
    bpm: 126,
    steps: 32,
    melodyVoice: 'chip',
    arpVoice: 'chip',
    bassVoice: 'bass',
    melodyGain: 0.12,
    arpGain: 0.06,
    bassGain: 0.16,
    drumGain: 0.11,
    melody: [
      72, _, 72, 75, 79, _, 75, _, 77, _, 75, 74, 72, _, _, _,
      75, _, 75, 79, 84, _, 82, _, 79, _, 77, 74, 72, _, _, _,
    ],
    arp: [
      60, _, 63, _, 67, _, 63, _, 56, _, 60, _, 63, _, 60, _,
      58, _, 62, _, 65, _, 62, _, 55, _, 59, _, 62, _, 59, _,
    ],
    bass: [
      48, _, 48, _, 43, _, 48, _, 44, _, 44, _, 48, _, 44, _,
      46, _, 46, _, 41, _, 46, _, 43, _, 43, _, 47, _, 43, _,
    ],
    drums: [
      'kick', _, 'wood', _, 'kick', 'kick', 'wood', _, 'kick', _, 'wood', _, 'kick', _, 'wood', 'hat',
      'kick', _, 'wood', _, 'kick', 'kick', 'wood', _, 'kick', 'wood', 'kick', _, 'wood', _, 'kick', _,
    ],
  },

  // 16. 2048：治愈系温暖电钢琶音 (Eb 大调)
  'game-2048': {
    title: '2048 · 静谧星河',
    bpm: 90,
    steps: 32,
    melodyVoice: 'bell',
    arpVoice: 'pad',
    bassVoice: 'bass',
    melodyGain: 0.15,
    arpGain: 0.09,
    bassGain: 0.12,
    drumGain: 0.04,
    melody: [
      75, _, _, 79, 82, _, _, 79, 77, _, 75, _, 72, _, _, _,
      77, _, _, 80, 82, _, _, 80, 79, _, 77, _, 75, _, _, _,
    ],
    arp: [
      63, _, 67, _, 70, _, 75, _, 60, _, 63, _, 67, _, 72, _,
      65, _, 68, _, 72, _, 77, _, 67, _, 70, _, 74, _, 79, _,
    ],
    bass: [
      51, _, _, _, _, _, 51, _, 48, _, _, _, _, _, 48, _,
      44, _, _, _, _, _, 44, _, 46, _, _, _, _, _, 46, _,
    ],
    drums: [
      _, _, _, _, 'hat', _, _, _, _, _, _, _, 'wood', _, _, _,
      _, _, _, _, 'hat', _, _, _, _, _, _, _, 'wood', _, _, _,
    ],
  },

  // 17. 俄罗斯方块：东欧灵动舞曲风经典韵律 (E 小调)
  tetris: {
    title: '俄罗斯方块 · 俄风舞曲',
    bpm: 134,
    steps: 32,
    melodyVoice: 'chip',
    arpVoice: 'pluck',
    bassVoice: 'bass',
    melodyGain: 0.12,
    arpGain: 0.08,
    bassGain: 0.15,
    drumGain: 0.09,
    melody: [
      76, _, 71, 72, 74, _, 72, 71, 69, _, 69, 72, 76, _, 74, 72,
      71, _, _, 72, 74, _, 76, _, 72, _, 69, _, 69, _, _, _,
    ],
    arp: [
      64, _, 68, _, 71, _, 68, _, 57, _, 60, _, 64, _, 60, _,
      59, _, 64, _, 68, _, 64, _, 57, _, 60, _, 64, _, 60, _,
    ],
    bass: [
      40, _, 52, _, 40, _, 52, _, 45, _, 57, _, 45, _, 57, _,
      44, _, 56, _, 40, _, 52, _, 45, _, 57, _, 45, _, 40, _,
    ],
    drums: [
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', _, 'hat', _, 'wood', _, 'hat', _,
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', _, 'wood', _, 'kick', _, 'hat', _,
    ],
  },

  // 18. 扫雷：极简专注钟表微步 (D 小调)
  minesweeper: {
    title: '扫雷 · 冷静推演',
    bpm: 100,
    steps: 32,
    melodyVoice: 'pluck',
    arpVoice: 'bell',
    bassVoice: 'pad',
    melodyGain: 0.14,
    arpGain: 0.08,
    bassGain: 0.11,
    drumGain: 0.06,
    melody: [
      74, _, _, 77, _, _, 76, _, 74, _, 72, _, 69, _, _, _,
      72, _, _, 76, _, _, 77, _, 79, _, 76, _, 74, _, _, _,
    ],
    arp: [
      62, _, 69, _, 65, _, 69, _, 60, _, 67, _, 64, _, 67, _,
      58, _, 65, _, 62, _, 65, _, 61, _, 67, _, 64, _, 67, _,
    ],
    bass: [
      50, _, _, _, _, _, _, _, 48, _, _, _, _, _, _, _,
      46, _, _, _, _, _, _, _, 45, _, _, _, _, _, _, _,
    ],
    drums: [
      'wood', _, 'hat', _, 'wood', _, 'hat', _, 'wood', _, 'hat', _, 'wood', _, 'hat', _,
      'wood', _, 'hat', _, 'wood', _, 'hat', _, 'wood', _, 'hat', _, 'wood', _, 'hat', _,
    ],
  },

  // 外置 H5 游戏默认轻快背景音乐
  custom: {
    title: '街机时间 · 自由畅玩',
    bpm: 114,
    steps: 32,
    melodyVoice: 'lead',
    arpVoice: 'pluck',
    bassVoice: 'bass',
    melodyGain: 0.13,
    arpGain: 0.08,
    bassGain: 0.14,
    drumGain: 0.08,
    melody: [
      72, _, 76, _, 79, _, 84, _, 81, _, 79, _, 76, _, _, _,
      74, _, 77, _, 81, _, 79, _, 76, _, 74, _, 72, _, _, _,
    ],
    arp: [
      60, _, 64, _, 67, _, 64, _, 65, _, 69, _, 72, _, 69, _,
      62, _, 65, _, 69, _, 65, _, 67, _, 71, _, 74, _, 71, _,
    ],
    bass: [
      48, _, _, _, 48, _, _, _, 53, _, _, _, 53, _, _, _,
      50, _, _, _, 50, _, _, _, 55, _, _, _, 48, _, _, _,
    ],
    drums: [
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', _, 'hat', _, 'wood', _, 'hat', _,
      'kick', _, 'hat', _, 'wood', _, 'hat', _, 'kick', _, 'hat', _, 'wood', _, _, _,
    ],
  },
};

export function getBgmTrackTitle(trackId: BgmTrackId): string {
  return TRACKS[trackId]?.title ?? TRACKS.lobby.title;
}

class BgmEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private enabled = true;
  private volume = 0.45;
  private currentTrack: BgmTrackId = 'lobby';
  private stepIndex = 0;
  private nextNoteTime = 0;
  private timerId: number | null = null;
  private unlocked = false;
  private hidden = false;
  private listenersBound = false;

  constructor() {
    if (typeof window !== 'undefined') {
      this.enabled = localStorage.getItem('ngl_bgm') !== '0';
      const savedVol = Number(localStorage.getItem('ngl_bgm_vol'));
      if (Number.isFinite(savedVol) && savedVol >= 0.05 && savedVol <= 1) {
        this.volume = savedVol;
      }
      this.bindGlobalLifecycle();
    }
  }

  public getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!this.ctx) {
      this.ctx = new Ctx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.08);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private bindGlobalLifecycle(): void {
    if (this.listenersBound || typeof window === 'undefined') return;
    this.listenersBound = true;

    const unlockAudio = () => {
      const ctx = this.getAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        ctx.resume().then(() => {
          this.unlocked = true;
          this.syncPlaybackState();
        }).catch(() => undefined);
      } else {
        this.unlocked = true;
        this.syncPlaybackState();
      }
    };

    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('touchstart', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });

    document.addEventListener('visibilitychange', () => {
      this.hidden = document.hidden;
      this.syncPlaybackState();
    });
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getVolume(): number {
    return this.volume;
  }

  public getCurrentTrack(): BgmTrackId {
    return this.currentTrack;
  }

  public setEnabled(next: boolean): void {
    this.enabled = next;
    if (typeof window !== 'undefined') {
      localStorage.setItem('ngl_bgm', next ? '1' : '0');
    }
    if (next) {
      const ctx = this.getAudioContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().then(() => {
          this.unlocked = true;
          this.syncPlaybackState();
        }).catch(() => undefined);
      } else if (ctx) {
        this.unlocked = true;
      }
    }
    this.syncPlaybackState();
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0.05, Math.min(1, vol));
    if (typeof window !== 'undefined') {
      localStorage.setItem('ngl_bgm_vol', String(this.volume));
    }
    if (this.ctx && this.masterGain && this.enabled && !this.hidden && this.unlocked) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.volume, now, 0.08);
    }
  }

  public setTrack(trackId: BgmTrackId): void {
    const ctx = this.getAudioContext();
    if (ctx && !this.unlocked) {
      if (ctx.state === 'running') {
        this.unlocked = true;
      } else if (ctx.state === 'suspended') {
        ctx.resume().then(() => {
          if (ctx.state === 'running') {
            this.unlocked = true;
            this.syncPlaybackState();
          }
        }).catch(() => undefined);
      }
    }

    if (this.currentTrack === trackId) {
      this.syncPlaybackState();
      return;
    }
    this.currentTrack = trackId;
    this.stepIndex = 0;

    if (this.ctx && this.masterGain && this.enabled && !this.hidden && this.unlocked) {
      // Gentle dip & fade-in on track switch
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
      this.masterGain.gain.linearRampToValueAtTime(0.01, now + 0.14);
      this.masterGain.gain.linearRampToValueAtTime(this.volume, now + 0.45);
      this.nextNoteTime = now + 0.16;
    }
    this.syncPlaybackState();
  }

  private syncPlaybackState(): void {
    const shouldPlay = this.enabled && !this.hidden && this.unlocked;
    if (!shouldPlay) {
      this.stopScheduler();
      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0, now, 0.06);
      }
      return;
    }

    const ctx = this.getAudioContext();
    if (!ctx || !this.masterGain) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => undefined);
    }

    const now = ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(this.volume, now, 0.18);

    if (this.timerId === null) {
      this.nextNoteTime = now + 0.06;
      this.timerId = window.setInterval(() => this.schedulerTick(), 60);
    }
  }

  private stopScheduler(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  private schedulerTick(): void {
    if (!this.ctx || !this.masterGain) return;
    const comp = TRACKS[this.currentTrack] ?? TRACKS.lobby;
    const stepDuration = 60 / comp.bpm / 4; // 16th note
    const lookaheadSec = 0.16;

    // Catch up if tab resumed after long pause
    if (this.nextNoteTime < this.ctx.currentTime - 0.5) {
      this.nextNoteTime = this.ctx.currentTime + 0.05;
    }

    while (this.nextNoteTime < this.ctx.currentTime + lookaheadSec) {
      this.scheduleStep(comp, this.stepIndex, this.nextNoteTime, stepDuration);
      this.nextNoteTime += stepDuration;
      this.stepIndex = (this.stepIndex + 1) % comp.steps;
    }
  }

  private scheduleStep(comp: TrackComposition, step: number, time: number, stepDur: number): void {
    const melNote = comp.melody[step % comp.melody.length];
    if (melNote !== null && melNote !== undefined) {
      this.playVoice(comp.melodyVoice, midiToFreq(melNote), time, stepDur * 2.1, comp.melodyGain ?? 0.14);
    }

    const arpNote = comp.arp[step % comp.arp.length];
    if (arpNote !== null && arpNote !== undefined) {
      this.playVoice(comp.arpVoice, midiToFreq(arpNote), time, stepDur * 2.4, comp.arpGain ?? 0.08);
    }

    const bassNote = comp.bass[step % comp.bass.length];
    if (bassNote !== null && bassNote !== undefined) {
      this.playVoice(comp.bassVoice, midiToFreq(bassNote), time, stepDur * 3.4, comp.bassGain ?? 0.14);
    }

    if (comp.drums) {
      const drum = comp.drums[step % comp.drums.length];
      if (drum) {
        this.playDrum(drum, time, comp.drumGain ?? 0.08);
      }
    }
  }

  private playVoice(kind: VoiceKind, freq: number, time: number, dur: number, peakGain: number): void {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    filter.type = 'lowpass';

    switch (kind) {
      case 'pluck':
        osc.type = 'triangle';
        filter.frequency.setValueAtTime(Math.min(4200, freq * 5), time);
        filter.frequency.exponentialRampToValueAtTime(Math.max(300, freq * 1.4), time + dur * 0.85);
        env.gain.setValueAtTime(0.0001, time);
        env.gain.linearRampToValueAtTime(peakGain, time + 0.008);
        env.gain.exponentialRampToValueAtTime(0.0008, time + dur);
        break;
      case 'bell':
        osc.type = 'sine';
        filter.frequency.setValueAtTime(5200, time);
        env.gain.setValueAtTime(0.0001, time);
        env.gain.linearRampToValueAtTime(peakGain, time + 0.01);
        env.gain.exponentialRampToValueAtTime(0.0008, time + dur * 1.35);
        break;
      case 'lead':
        osc.type = 'triangle';
        filter.frequency.setValueAtTime(2600, time);
        env.gain.setValueAtTime(0.0001, time);
        env.gain.linearRampToValueAtTime(peakGain, time + 0.015);
        env.gain.exponentialRampToValueAtTime(peakGain * 0.45, time + dur * 0.55);
        env.gain.exponentialRampToValueAtTime(0.0008, time + dur);
        break;
      case 'chip':
        osc.type = 'square';
        filter.frequency.setValueAtTime(1650, time);
        env.gain.setValueAtTime(0.0001, time);
        env.gain.linearRampToValueAtTime(peakGain * 0.72, time + 0.008);
        env.gain.exponentialRampToValueAtTime(0.0008, time + dur * 0.85);
        break;
      case 'pad':
        osc.type = 'sine';
        filter.frequency.setValueAtTime(1200, time);
        env.gain.setValueAtTime(0.0001, time);
        env.gain.linearRampToValueAtTime(peakGain, time + Math.min(0.12, dur * 0.35));
        env.gain.exponentialRampToValueAtTime(0.0008, time + dur * 1.5);
        break;
      case 'bass':
        osc.type = 'triangle';
        filter.frequency.setValueAtTime(480, time);
        env.gain.setValueAtTime(0.0001, time);
        env.gain.linearRampToValueAtTime(peakGain, time + 0.012);
        env.gain.exponentialRampToValueAtTime(0.0008, time + dur);
        break;
    }

    osc.frequency.setValueAtTime(freq, time);
    osc.connect(filter);
    filter.connect(env);
    env.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + dur * 1.55 + 0.04);
  }

  private playDrum(kind: DrumKind, time: number, gainLevel: number): void {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;

    if (kind === 'kick') {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(135, time);
      osc.frequency.exponentialRampToValueAtTime(44, time + 0.09);
      env.gain.setValueAtTime(gainLevel * 1.35, time);
      env.gain.exponentialRampToValueAtTime(0.0008, time + 0.11);
      osc.connect(env);
      env.connect(this.masterGain);
      osc.start(time);
      osc.stop(time + 0.13);
      return;
    }

    if (kind === 'wood') {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(760, time);
      osc.frequency.exponentialRampToValueAtTime(420, time + 0.04);
      env.gain.setValueAtTime(gainLevel * 0.85, time);
      env.gain.exponentialRampToValueAtTime(0.0008, time + 0.055);
      osc.connect(env);
      env.connect(this.masterGain);
      osc.start(time);
      osc.stop(time + 0.07);
      return;
    }

    // hat: crisp filtered noise burst
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(6500, time);
      const env = ctx.createGain();
      env.gain.setValueAtTime(gainLevel * 0.55, time);
      env.gain.exponentialRampToValueAtTime(0.0008, time + 0.045);
      src.connect(hp);
      hp.connect(env);
      env.connect(this.masterGain);
      src.start(time);
      src.stop(time + 0.055);
    }
  }
}

export const bgm = new BgmEngine();

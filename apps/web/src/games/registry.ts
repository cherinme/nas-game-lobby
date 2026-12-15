import React from 'react';
import type { BuiltinGameId } from '@nas-lobby/shared';
import type { MultiplayerGameProps, SoloGameProps } from './types';

export const MULTIPLAYER_GAMES: Partial<
  Record<BuiltinGameId, React.LazyExoticComponent<React.ComponentType<MultiplayerGameProps>>>
> = {
  gomoku: React.lazy(() => import('./board/GomokuGame')),
  tictactoe: React.lazy(() => import('./board/TicTacToeGame')),
  'flip-chess': React.lazy(() => import('./board/FlipChessGame')),
  ludo: React.lazy(() => import('./board/LudoGame')),
  xiangqi: React.lazy(() => import('./board/XiangqiGame')),
  uno: React.lazy(() => import('./board/UnoGame')),
  doudizhu: React.lazy(() => import('./board/DoudizhuGame')),
  'draw-guess': React.lazy(() => import('./party/DrawGuessGame')),
  undercover: React.lazy(() => import('./party/UndercoverGame')),
  werewolf: React.lazy(() => import('./party/WerewolfGame')),
  'quiz-rush': React.lazy(() => import('./party/QuizRushGame')),
  'snake-arena': React.lazy(() => import('./realtime/SnakeArenaGame')),
  'air-hockey': React.lazy(() => import('./realtime/AirHockeyGame')),
  'reaction-pk': React.lazy(() => import('./realtime/ReactionPkGame')),
  'tank-battle': React.lazy(() => import('./realtime/TankBattleGame')),
};

export const SOLO_GAMES: Partial<
  Record<BuiltinGameId, React.LazyExoticComponent<React.ComponentType<SoloGameProps>>>
> = {
  'game-2048': React.lazy(() => import('./solo/Game2048')),
  tetris: React.lazy(() => import('./solo/TetrisGame')),
  minesweeper: React.lazy(() => import('./solo/MinesweeperGame')),
};

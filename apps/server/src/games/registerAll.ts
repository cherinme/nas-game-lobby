import { registerGamePlugin } from './registry.js';
import { gomokuPlugin } from './gomoku.js';
import { tictactoePlugin } from './tictactoe.js';
import { flipChessPlugin } from './flipChess.js';
import { ludoPlugin } from './ludo.js';
import { xiangqiPlugin } from './xiangqi.js';
import { unoPlugin } from './uno.js';
import { doudizhuPlugin } from './doudizhu.js';
import { drawGuessPlugin } from './drawGuess.js';
import { undercoverPlugin } from './undercover.js';
import { werewolfPlugin } from './werewolf.js';
import { quizRushPlugin } from './quizRush.js';
import { snakeArenaPlugin } from './snakeArena.js';
import { airHockeyPlugin } from './airHockey.js';
import { reactionPkPlugin } from './reactionPk.js';
import { tankBattlePlugin } from './tankBattle.js';

let registered = false;

export function registerAllBuiltinGames(): void {
  if (registered) return;
  registered = true;

  registerGamePlugin(gomokuPlugin);
  registerGamePlugin(tictactoePlugin);
  registerGamePlugin(flipChessPlugin);
  registerGamePlugin(ludoPlugin);
  registerGamePlugin(xiangqiPlugin);
  registerGamePlugin(unoPlugin);
  registerGamePlugin(doudizhuPlugin);
  registerGamePlugin(drawGuessPlugin);
  registerGamePlugin(undercoverPlugin);
  registerGamePlugin(werewolfPlugin);
  registerGamePlugin(quizRushPlugin);
  registerGamePlugin(snakeArenaPlugin);
  registerGamePlugin(airHockeyPlugin);
  registerGamePlugin(reactionPkPlugin);
  registerGamePlugin(tankBattlePlugin);
}

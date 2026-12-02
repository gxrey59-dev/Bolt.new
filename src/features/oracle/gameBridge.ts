import type { GameAction } from './commands';
export interface GameControl {
  run: (action: GameAction) => string;
  status: () => string;
}
let current: GameControl | null = null;
export function bindGame(control: GameControl) {
  current = control;
  return () => {
    if (current === control) current = null;
  };
}
export function currentGame() {
  return current;
}

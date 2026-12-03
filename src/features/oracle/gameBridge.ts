import type { GameAction } from './commands';
export interface GameControl {
  run: (action: GameAction) => string;
  status: () => string;
}
let current: GameControl | null = null;
const ready = new EventTarget();
export function bindGame(control: GameControl) {
  const wasMounted = Boolean(current);
  current = control;
  if (!wasMounted) ready.dispatchEvent(new Event('mounted'));
  return () => {
    if (current === control) current = null;
  };
}
export function currentGame() {
  return current;
}
export function waitForGame() {
  if (current) return Promise.resolve();
  return new Promise<void>((resolve) => {
    function finish() {
      clearTimeout(timeout);
      ready.removeEventListener('mounted', finish);
      resolve();
    }
    const timeout = setTimeout(finish, 4000);
    ready.addEventListener('mounted', finish, { once: true });
  });
}

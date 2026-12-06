import type { HedgePowerFamily } from '../hedgePowers/types';

export const oracleName = 'oracle999x-smx210-8core';
export const arenas = ['vault-grid', 'bullion-stacks', 'vault-lock'] as const;
export type Arena = typeof arenas[number];

export type GameAction =
  | { kind: 'status' | 'hint' | 'step' | 'auto' | 'pause' | 'round' | 'tour' }
  | { kind: 'arena'; arena: Arena }
  | { kind: 'cell'; cell: string }
  | { kind: 'take'; pile: number; count: number }
  | { kind: 'mode'; mode: 'guided-mastery' | 'guaranteed-win' };
export type Direction = GameAction | { kind: 'navigate'; screen: string } | { kind: 'metrics' } | { kind: 'powers' } | { kind: 'hedge-powers'; family: HedgePowerFamily } | {
  kind: 'help';
} | { kind: 'screens' };

const normalize = (text: string) => text.trim().toLowerCase().replace(/[.!?]+$/, '')
  .replace(/\s+/g, ' ').replace(/^(?:please |can you |could you )+/, '');

export function isTakeControl(text: string): boolean {
  return /^(take control|take over|give me control|my turn|let me play)( of the game| of the bot| the game| the bot)?$/.test(normalize(text));
}

// Pairing may only be initiated locally by the person using the Bolt tab.
export function isPairRequest(text: string): boolean {
  return /^(?:pair(?: with (?:my )?chatgpt| chatgpt| and optimi[sz]e)?|connect (?:my )?chatgpt)$/.test(normalize(text));
}

export function parseDirection(text: string, screens: Record<string, string>): Direction | null {
  const s = normalize(text);
  if (
    /^(pause|stop|take over|take control|my turn|give me control|let me play)( autoplay| the game| the bot)?$/
      .test(s)
  ) return { kind: 'pause' };
  if (/^(play|run|autoplay) (all( three| 3)? (arenas|games)|the (full|whole) game)$/.test(s)) {
    return { kind: 'tour' };
  }
  if (
    /^(autoplay|auto-play|play automatically|play this round|play the round|resume|start autoplay)$/.test(s)
  ) return { kind: 'auto' };
  if (/^(step|best move|play (the |your )?best move|make (a|one) move|play one move)$/.test(s)) {
    return { kind: 'step' };
  }
  if (/^(hint|give me a hint|explain( the board| this move)?|what should i play)$/.test(s)) {
    return { kind: 'hint' };
  }
  if (/^(status|where am i|what.s the score|show (the )?board)$/.test(s)) return { kind: 'status' };
  if (/^(new round|next round|deal( a)? new board)$/.test(s)) return { kind: 'round' };
  if (/^(list (screens|tabs)|show (all )?tabs)$/.test(s)) return { kind: 'screens' };
  if (/^(?:(?:open|use|show) )?(?:team powers|x[ -]?men powers|powers)$/.test(s)) return { kind: 'powers' };
  if (Object.prototype.hasOwnProperty.call(screens, 'wolverine') && /^(?:use )?wolverine self[- ]heal$/.test(s)) {
    return { kind: 'navigate', screen: 'wolverine' };
  }
  const hedgeTarget = s.replace(/^(?:(?:open|use|show) (?:the )?)/, '');
  if (/^(?:danny phantom(?: powers)?|hedge powers)$/.test(hedgeTarget)) return { kind: 'hedge-powers', family: 'phantom' };
  if (/^sacred geometry(?: powers)?$/.test(hedgeTarget)) return { kind: 'hedge-powers', family: 'geometry' };
  if (/^(?:daemon capital|good daemon|daemon mandate)$/.test(hedgeTarget) && Object.prototype.hasOwnProperty.call(screens, 'daemon-capital')) {
    return { kind: 'navigate', screen: 'daemon-capital' };
  }
  if (/^maxwell(?:['’]?s)? gate$/.test(hedgeTarget)) return { kind: 'hedge-powers', family: 'maxwell' };
  if (/^(?:mr\.?[ -]glass|mister glass|elijah (?:price|glass))(?: powers)?$/.test(hedgeTarget)) return { kind: 'hedge-powers', family: 'glass' };
  if (/^(help|commands|what can you do)$/.test(s)) return { kind: 'help' };
  if (
    /^(metrics|merchant metrics|show (public |merchant )?revenue|what did i earn|how much did (i|we) earn)$/
      .test(s)
  ) return { kind: 'metrics' };
  if (/^(guided mastery|always[- ]win|(?:(?:enable|activate|turn on|use) )?god[- ]mode(?: on)?)$/.test(s)) {
    return { kind: 'mode', mode: s === 'guided mastery' ? 'guided-mastery' : 'guaranteed-win' };
  }
  const cell = /^(?:(?:play|cut|seal|select) )?([a-e][1-7])$/.exec(s);
  if (cell) return { kind: 'cell', cell: cell[1].toUpperCase() };
  const take = /^take ([1-9]\d?) (?:chips? )?from (?:stack |vault )?([a-d])$/.exec(s);
  if (take) return { kind: 'take', pile: take[2].charCodeAt(0) - 97, count: Number(take[1]) };
  const target = s.replace(/^(?:open|switch to|show me|go to|show|play) (?:the )?/, '');
  const arena = arenas.find((a) => a.replace(/-/g, ' ') === target);
  if (arena) return { kind: 'arena', arena };
  const screen = Object.entries(screens).find(([id, name]) => id === target || name.toLowerCase() === target);
  return screen ? { kind: 'navigate', screen: screen[0] } : null;
}

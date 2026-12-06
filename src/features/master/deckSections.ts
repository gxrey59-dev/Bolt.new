import { screens } from './screens';

export const deckSections = [
  'command', 'fleet', 'stream', 'dyno', 'house', 'throttle', 'forge', 'mint', 'sales',
  'wallets', 'queue', 'verifier', 'contracts', 'reputation', 'alerts', 'ledger', 'runbook',
] as const;
export type DeckSection = typeof deckSections[number];
export type CockpitScreen = keyof typeof screens | `deck-${DeckSection}`;

export const deckLabels = deckSections.map(section => section.toUpperCase());
export const cockpitScreens = Object.fromEntries([
  ...deckSections.map(section => [`deck-${section}`, section.toUpperCase()]),
  ...Object.entries(screens),
]) as Record<CockpitScreen, string>;

export function isCockpitScreen(id: string): id is CockpitScreen {
  return Object.prototype.hasOwnProperty.call(cockpitScreens, id);
}

export function activeDeckSection(screen: CockpitScreen): DeckSection | null {
  if (screen === 'pit-lane') return 'command';
  return screen.startsWith('deck-') ? screen.slice(5) as DeckSection : null;
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDirection } from './commands.ts';

test('Wolverine self-heal opens the available recovery view without dispatching a job', () => {
  const screens = { wolverine: 'Wolverine' };
  const expected = { kind: 'navigate', screen: 'wolverine' };
  assert.deepEqual(parseDirection('Use wolverine self heal', screens), expected);
  assert.deepEqual(parseDirection('Please use Wolverine self-heal!', screens), expected);
  assert.deepEqual(parseDirection('open Wolverine', screens), expected);
  assert.equal(parseDirection('use Wolverine self-heal', {}), null);
});

test('named hedge power commands select a family without navigating away from an arena', () => {
  for (const [text, family] of [
    ['open Danny Phantom', 'phantom'], ['use hedge powers', 'phantom'],
    ['show the sacred geometry powers', 'geometry'], ['Maxwell gate', 'maxwell'], ['open Maxwell’s Gate', 'maxwell'],
    ['open Mr. Glass', 'glass'], ['use Mr Glass powers', 'glass'], ['Mr-Glass', 'glass'],
    ['show Elijah Price', 'glass'], ['please open Elijah Glass', 'glass'], ['Mister Glass', 'glass'],
  ]) assert.deepEqual(parseDirection(text, {}), { kind: 'hedge-powers', family });
  assert.equal(parseDirection('trade with Maxwell gate', {}), null);
  assert.equal(parseDirection('trade with Mr. Glass', {}), null);
});

test('the Daemon mandate opens its registered screen and has no remote trading command', () => {
  for (const phrase of ['open Daemon Capital', 'show the Good Daemon', 'open daemon mandate']) {
    assert.deepEqual(parseDirection(phrase, { 'daemon-capital': 'Daemon Capital' }), { kind: 'navigate', screen: 'daemon-capital' });
  }
  assert.equal(parseDirection('buy using the good daemon', {}), null);
});

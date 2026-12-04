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

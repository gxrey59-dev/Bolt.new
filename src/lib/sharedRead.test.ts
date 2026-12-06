import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSharedRead } from './sharedRead.ts';

test('concurrent reads deduplicate, and one widget can give up without aborting the other', async () => {
  const read = createSharedRead<string>();
  let starts = 0;
  let finish!: (value: string) => void;
  const network = () => { starts++; return new Promise<string>(resolve => { finish = resolve; }); };
  const controller = new AbortController();
  const first = read('operator-a:config', network, controller.signal);
  const second = read('operator-a:config', network);
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  finish('live');
  assert.equal(await second, 'live');
  assert.equal(starts, 1);
  await assert.rejects(read('operator-a:config', async () => { starts++; throw new Error('offline'); }), /offline/);
  assert.equal(await read('operator-a:config', async () => { starts++; return 'back'; }), 'back');
  assert.equal(starts, 3);
});

test('sessions never share financial reads', async () => {
  const read = createSharedRead<number>();
  const one = read('operator-a:account', async () => 1);
  const two = read('operator-b:account', async () => 2);
  assert.deepEqual(await Promise.all([one, two]), [1, 2]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { coverage, roster } from '../src/features/xmen/roster.ts';
import { powerLabels } from '../src/features/xmen/types.ts';

test('all dated membership tables in the pinned index are represented and equipped', () => {
  assert.match(coverage.source, /PermanentLink\/1389431628$/);
  assert.equal(coverage.sections.length, 24);
  assert.equal(coverage.sections.reduce((sum, section) => sum + section.rows, 0), 241);
  assert.equal(roster.length, 167);
  assert.equal(new Set(roster.map(member => member.id)).size, roster.length);
  for (const member of roster) {
    assert.ok(member.name && member.identity && member.power, member.id);
    assert.ok(member.teams.length && member.roles.length, member.id);
    assert.ok(member.roles.every(id => Object.hasOwn(powerLabels, id)), member.id);
    assert.equal(new URL(member.source).protocol, 'https:');
  }
  assert.deepEqual(new Set(roster.flatMap(member => member.roles)), new Set(Object.keys(powerLabels)));
});

test('membership counts reconcile with the source after grouping repeated team appearances', () => {
  const count = team => roster.filter(member => member.teams.includes(team)).length;
  // The Wolverine row includes both Logan and Old Man Logan, two distinct members.
  assert.equal(count('X-Men'), 109);
  assert.equal(count('Original X-Men'), 6);
  assert.equal(count('Other status'), 6);
  for (const [team, expected] of [
    ['New Mutants graduates', 9], ['Muir Island', 12], ['Phalanx invasion', 4],
    ['Mannite rescue', 6], ['Genoshan assault', 7], ['Street team', 11],
    ['X-Men in training', 34], ['X-Force', 11], ['X-Club', 7],
    ['Time-displaced X-Men', 17], ['London X-Men', 9],
  ]) assert.equal(count(team), expected, team);
  assert.deepEqual(roster.filter(m => m.name === 'Xorn').map(m => m.identity).sort(), ['Kuan-Yin Xorn', 'Shen Xorn']);
  assert.equal(roster.filter(m => m.name.startsWith('Stepford Cuckoos')).length, 3);
  for (const id of ['wolverine', 'old-man-logan', 'laura-kinney', 'cloak', 'dagger']) {
    assert.ok(roster.some(member => member.id === id), id);
  }
});

test('five issue-specific field teams resolve to the right identities and appear in the team filter', async () => {
  const { fieldTeams } = await import('../src/features/xmen/fieldTeams.ts');
  assert.deepEqual(fieldTeams.map(team => team.members.length), [8, 8, 6, 5, 7]);
  for (const field of fieldTeams) {
    assert.deepEqual(roster.filter(m => m.teams.includes(field.team)).map(m => m.id).sort(), [...field.members].sort());
    assert.ok(field.issue.includes('#'));
    assert.equal(new URL(field.source).protocol, 'https:');
  }
  assert.deepEqual(fieldTeams[2].members, ['cyclops', 'wolverine', 'gambit', 'rogue', 'betsy-braddock', 'beast']);
  assert.deepEqual(fieldTeams[3].members, ['storm', 'angel', 'colossus', 'iceman', 'jean-grey']);
  assert.ok(fieldTeams[0].members.includes('thunderbird-john-proudstar'));
  assert.ok(fieldTeams[4].members.includes('laura-kinney'));
  assert.ok(!fieldTeams[4].members.includes('wolverine'));
  for (const role of ['trace', 'restore', 'sense', 'shield', 'focus', 'charge']) {
    assert.ok(roster.find(m => m.id === 'wolverine')?.roles.includes(role));
  }
});

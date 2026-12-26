import { expect, test } from 'bun:test';

import { isValid } from '../src/anticheat';
import { reportPlayer } from './support';

const normal = reportPlayer('normal', 'x', 30);
const cheater = { ...normal, name: 'cheater', score: 100_000 };

test.each([
  ['a normal player', normal, [normal, normal], true],
  ['a player alone on the server', normal, [normal], false],
  ['impossible stats', cheater, [cheater, normal], false],
])('isValid for %s', (_, player, players, expected) => {
  expect(isValid(player as any, { players, port: 7777 } as any)).toBe(expected);
});

import { describe, expect, test } from 'bun:test';

import {
  cleanPlayerName,
  getClientIp,
  getFullMapName,
  handlebarsHelpers as helpers,
  isPublicIp,
  matchClan,
  prepareStats,
  removeSpaces,
  removeTrailingDigits,
  stripClanTags,
  stripFormating,
  tryConvertIpv6ToIpv4,
} from '../src/helpers';
import { removeDiacritics } from '../src/removeAccents';
import { reportPlayer } from './support';

test.each([
  ['8.8.8.8', true],
  ['100.63.255.255', true],
  ['100.128.0.0', true],
  ['172.32.0.1', true],
  ['223.255.255.255', true],
  ['0.0.0.0', false],
  ['10.1.2.3', false],
  ['100.64.0.0', false],
  ['100.127.255.255', false],
  ['127.0.0.1', false],
  ['169.254.169.254', false],
  ['172.31.255.255', false],
  ['192.168.1.1', false],
  ['198.19.0.1', false],
  ['203.0.113.5', false],
  ['224.0.0.1', false],
  ['255.255.255.255', false],
  ['::1', false],
  ['::ffff:10.0.0.1', false],
  ['localhost', false],
  ['', false],
])('isPublicIp(%p) is %p', (ip, expected) => {
  expect(isPublicIp(ip)).toBe(expected);
});

test.each([
  ['::ffff:192.0.2.1', '192.0.2.1'],
  ['192.0.2.1', '192.0.2.1'],
  ['::1', '::1'],
])('tryConvertIpv6ToIpv4(%p) is %p', (ip, expected) => {
  expect(tryConvertIpv6ToIpv4(ip)).toBe(expected);
});

test.each([
  ['198.51.100.7, 10.0.0.1', '10.9.9.9', '198.51.100.7'],
  ['::ffff:198.51.100.7', '10.9.9.9', '198.51.100.7'],
  [undefined, '::ffff:10.9.9.9', '10.9.9.9'],
])('getClientIp with x-forwarded-for %p and socket %p is %p', (forwarded, remoteAddress, expected) => {
  const request = { header: () => forwarded, connection: { remoteAddress } };

  expect(getClientIp(request as any)).toBe(expected);
});

test.each([
  ['Feigned Beliefs (VM)', 'mp-vm-feignedbeliefs'],
  ['Junk (VM)', 'mp-vm-junk'],
  ['MP-Emerald.tvm', 'mp-beml-emerald'],
  ['nope map', undefined],
])('getFullMapName(%p) is %p', (map, expected) => {
  expect(getFullMapName(map)).toBe(expected);
});

describe('player names', () => {
  test.each([
    ['nw°Alpha', 'alpha'],
    ['Alpha123', 'alpha'],
    ['Ünïcödé', 'unicode'],
    ['  spaced   out  ', 'spaced out'],
    ['[c=ff0000]Red', 'red'],
    ['°°°', ''],
  ])('cleanPlayerName(%p) is %p', (name, expected) => {
    expect(cleanPlayerName(name)).toBe(expected);
  });

  test('clan tags', () => {
    expect(matchClan('nw°Alpha')).toEqual({ clan: 'nw', name: 'Alpha' });
    expect(matchClan('Alpha')).toBeUndefined();
    expect(stripClanTags('nw°Alpha')).toBe('Alpha');
    expect(stripClanTags('Alpha')).toBe('Alpha');
  });

  test('formatting, spaces, digits and accents', () => {
    expect(stripFormating('[b][u][i][c=fff]x')).toBe('x');
    expect(removeSpaces(' a  b ')).toBe('a b');
    expect(removeTrailingDigits('a1234')).toBe('a1 ');
    expect(removeDiacritics('Příliš žluťoučký')).toBe('Prilis zlutoucky');
  });
});

describe('view helpers', () => {
  test.each([
    [0, '0 minutes'],
    [59, '59 minutes'],
    [60, '1 hours and 0 minutes'],
    [1441, '1 day and 1 minutes'],
    [3000, '2 days 2 hours and 0 minutes'],
    [undefined, '0 minutes'],
  ])('showMinutes(%p) is %p', (minutes, expected) => {
    expect(helpers.showMinutes(minutes)).toBe(expected);
  });

  test.each([
    ['showHours', [90], '2 hours'],
    ['urlencode', ['a/b %'], 'a%2Fb%20%25'],
    ['json', [{ a: 1 }], '{"a":1}'],
    ['translateStatName', ['flagCaptureStat'], 'Flag captures'],
    ['translateStatName', ['unknown'], 'unknown'],
    ['killsperminute', [{ kills: 3, deaths: 1, minutesonline: 2 }], '1.50'],
    ['killsperminute', [{ kills: 0, deaths: 0 }], ''],
    ['inc', [1], 2],
    ['countryname', ['cz'], 'Czech Republic'],
    ['countryname', [undefined], undefined],
    ['condPrint', [1, 1, 'yes'], 'yes'],
    ['condPrint', [1, 2, 'yes'], ''],
    ['emptyIfZero', [{ kills: 1 }, undefined], 0],
    ['emptyIfZero', [{}, 0], ''],
    ['emptyIfZero', [{}, 5], 5],
    ['emptyIfZero', [{}, 'text'], 'text'],
    ['mapImage', ['mp-x', 'loadscreens-chopped', true], '/static/loadscreens-chopped-thumbnails/mp-x.jpg'],
    ['mapImage', ['mp-x', 'maps', false], 'https://map-images.tribesrevengeance.net/maps/mp-x.jpg'],
    ['mapName', ['MP-Emerald (VM).tvm'], 'Emerald'],
    ['mapName', [undefined], ''],
    ['humanDate', ['2020-01-02T03:04:05Z'], '2020-01-02'],
    ['humanTime', ['2020-01-02T03:04:05Z'], '03:04'],
  ] as [string, unknown[], unknown][])('%s(%j) is %p', (name, args, expected) => {
    expect(helpers[name](...args) as unknown).toBe(expected);
  });
});

describe('prepareStats', () => {
  test('aggregates stats, orders them and hides empty ones', () => {
    const stats = prepareStats([reportPlayer('a', 'x', 30), reportPlayer('b', 'y', 10)]);

    expect(stats.map((stat) => stat.key).toSorted()).toEqual(['flagCaptureStat', 'statMA']);
    expect(stats.find((stat) => stat.key === 'flagCaptureStat')).toEqual({
      key: 'flagCaptureStat',
      max: { value: 3, name: 'a', team: 'x' },
      min: { value: 1, name: 'b', team: 'y' },
      sum: 4,
      avg: 2,
    });
  });

  test('accepts no players', () => {
    expect(prepareStats([])).toEqual([]);
  });
});

import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from 'bun:test';
import dgram from 'dgram';
import { io as ioClient, Socket } from 'socket.io-client';

import { influx, Match, Server } from '../src/db';
import { handlebarsHelpers } from '../src/helpers';
import { parseTribesServerQueryReponse } from '../src/serverQuery';
import { handleTribesServerData, saveMatchResult } from '../src/tracker';
import { APP_URL, basicReport, clearDatabase, reportPlayer, seed, waitFor } from './support';

const DEAD_CHAT_SERVER = '10.5.5.7:7777';

beforeAll(async () => {
  await seed();
  const chat = { server: 'http://127.0.0.1:1/', username: 'admin', password: 'secret-password', enabled: false };
  await new Server({ _id: DEAD_CHAT_SERVER, name: 'Dead', lastseen: new Date(), chat }).save();
});

afterEach(() => mock.restore());
afterAll(clearDatabase);

test('servers.json does not contain the WebAdmin login', async () => {
  const text = await (await fetch(`${APP_URL}/servers.json`)).text();

  expect(text).toContain(DEAD_CHAT_SERVER);
  expect(text).not.toContain('secret-password');
  expect(text).not.toContain('"chat"');
});

test.each([
  ['STATS-52: unknown player', '/player/EY3-StyxKurumi', 404, 'Alias not found'],
  ['STATS-53: unknown player with a percent sign', '/player/50%25food50%25ping', 404, 'Alias not found'],
  ['STATS-53: known player with a percent sign', '/player/Bravo%25', 200, 'Bravo%'],
  ['STATS-53: player JSON with a percent sign', '/player/Bravo%25.json', 200, 'relatedNicknames'],
  ['STATS-53: persona with a percent sign', '/persona/50%25food', 404, 'Tribal not found'],
  ['STATS-53: search with a percent sign', '/search?name=vo%25', 200, 'Bravo%'],
  ['STATS-54: unknown server', '/server/176.9.148.187:7778', 404, 'Server not found'],
  ['STATS-54: scanner request', '/server/.env', 404, 'Server not found'],
  ['unknown match', '/matches/ffffffffffffffffffffffff', 404, 'Match not found'],
  ['invalid match id', '/matches/bogus', 404, 'Match not found'],
  ['unknown match JSON', '/matches/ffffffffffffffffffffffff.json', 404, 'Match not found'],
])('%s', async (_, path, status, text) => {
  const response = await fetch(APP_URL + path);

  expect(await response.text()).toContain(text);
  expect(response.status).toBe(status);
});

describe('STATS-3H: upload from a server that is not in the database', () => {
  const report = { port: 7777, players: [reportPlayer('New', 'Imperial', 30), reportPlayer('Bravo', 'Phoenix', 10)] };

  /** Replaces the network. The server answers the second packet, because UDP can lose packets. */
  function mockGameServer(answer?: object) {
    const packets: string[] = [];

    spyOn(dgram.Socket.prototype, 'send').mockImplementation(((_: Buffer, port: number, ip: string) => {
      packets.push(`${ip}:${port}`);

      if (answer && packets.length === 2) {
        handleTribesServerData({ ...basicReport, ip, hostport: String(port - 1), ...answer } as any);
      }
    }) as any);

    return packets;
  }

  test('queries the server, registers it and saves the match', async () => {
    const packets = mockGameServer({});
    await saveMatchResult('1.1.1.1', 7777, report as any);

    expect(packets).toEqual(['1.1.1.1:7778', '1.1.1.1:7778']);
    expect(await Match.findOne({ server: '1.1.1.1:7777' }).lean().exec()).toMatchObject({
      numplayers: 2,
      basicReport: { mapname: 'Feigned Beliefs (VM)' },
    });
    const population = await influx.query<any>(`SELECT players FROM population WHERE server = '1.1.1.1:7777'`);
    expect(population.map((x) => x.players)).toEqual([2]);
  });

  test('saves no match when the server does not answer', async () => {
    const packets = mockGameServer();
    await saveMatchResult('8.8.4.4', 7777, report as any);

    expect(packets.length).toBeGreaterThan(1);
    expect(await Match.countDocuments({ server: '8.8.4.4:7777' }).exec()).toBe(0);
  });

  test.each([
    ['10.0.0.5', 7777],
    ['127.0.0.1', 7777],
    ['100.85.26.94', 7777],
    ['not an ip', 7777],
    ['8.8.4.4', 65535],
    ['8.8.4.4', 'x'],
  ])('sends no packets to %p port %p', async (ip, port) => {
    const packets = mockGameServer();
    await saveMatchResult(ip, port as number, report as any);

    expect(packets).toEqual([]);
  });
});

describe('hostile input does not stop the app', () => {
  let socket: Socket;

  beforeAll(async () => {
    socket = ioClient(APP_URL, { transports: ['websocket'] });
    await waitFor(() => socket.connected);
  });

  afterAll(() => {
    socket.close();
  });

  const text = { usr: 'Tester', message: 'hello' };

  test.each([
    ['no data', undefined],
    ['null', null],
    ['objects as text', { server: 'x', usr: { toString: 1 }, message: { toString: 1 } }],
    ['an object as server', { ...text, server: { $ne: 1 } }],
    ['no server', text],
    ['an unknown server', { ...text, server: 'nowhere' }],
    ['a server without chat', { ...text, server: '10.1.2.3:7777' }],
    ['a server that is offline', { ...text, server: DEAD_CHAT_SERVER }],
  ])('chat message with %s', async (_, message) => {
    socket.emit('say', message);
    // The app waits 500 ms before it sends a message to the game.
    await Bun.sleep(700);

    expect((await fetch(`${APP_URL}/status.json`)).status).toBe(200);
    expect(socket.connected).toBe(true);
  });

  test.each([
    ['a huge index', '\\hostport\\7777\\player_4000000\\x', []],
    ['a property of arrays', '\\hostport\\7777\\isArray_constructor\\x', []],
    ['the prototype', '\\hostport\\7777\\player___proto__\\x', []],
    ['a gap', '\\hostport\\7777\\player_0\\a\\player_9\\b', [{ player: 'a' }, { player: 'b' }]],
  ])('server answer with %s as player index', (_, message, players) => {
    const isArray = Array.isArray;
    const data = parseTribesServerQueryReponse('8.8.8.8', 7777, message);
    const isArrayAfter = Array.isArray;
    Array.isArray = isArray;

    expect(isArrayAfter).toBe(isArray);
    expect(data.players as any).toEqual(players);
    expect(data.players.length).toBe(players.length);
  });
});

test('JSON inside a page cannot add HTML', () => {
  const value = { message: '</span><script>alert(1)</script>' };
  const json = handlebarsHelpers.json(value);

  expect(json).not.toContain('<');
  expect(JSON.parse(json)).toEqual(value);
});

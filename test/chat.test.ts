import { afterAll, beforeAll, expect, test } from 'bun:test';
import { io as ioClient } from 'socket.io-client';

import { Server } from '../src/db';
import { APP_URL, clearDatabase, SERVER_ID, seed, waitFor } from './support';

const CHAT_SERVER = '10.5.5.5:7777';
const AUTHORIZATION = `Basic ${Buffer.from('admin:pass').toString('base64')}`;

const consoleLines = [
  '&gt; Jos\u00e9: hello',
  '&gt; Bravo: (QuickChat) DYN_QKC_QCCOORD_10?',
  '&gt; admin text',
  'ignored',
];
const received: URLSearchParams[] = [];

/** Stands in for the WebAdmin of a game server. */
const webAdmin = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    if (request.headers.get('authorization') !== AUTHORIZATION) {
      return new Response('', { status: 401 });
    }

    if (request.method === 'POST') {
      received.push(new URLSearchParams(await request.text()));
      return new Response('ok');
    }

    const html = `<table><tr><td>a</td></tr><tr><td>b</td><td>${consoleLines.join('<br>')}</td></tr></table>`;

    return new Response(Buffer.from(html, 'latin1'));
  },
});

const redis = new Bun.RedisClient(process.env.REDIS);

beforeAll(async () => {
  await seed();
  const chat = { server: webAdmin.url.href, username: 'admin', password: 'pass', ok: false, enabled: true };
  await new Server({ _id: CHAT_SERVER, name: 'Chat', chat }).save();
});

afterAll(async () => {
  await clearDatabase();
  webAdmin.stop(true);
  redis.close();
});

async function readChat(server: string) {
  const html = await (await fetch(`${APP_URL}/server/${server}`)).text();
  const items = html.matchAll(/chat-user">([^<]*):<\/span>\s*<span class="chat-message">([^<]*)</g);

  return [...items].map(([, user, message]) => [user, message]);
}

test('reads chat lines from WebAdmin once and keeps them in Redis', async () => {
  await waitFor(async () => (await readChat(CHAT_SERVER)).length === 3, 5000);
  consoleLines.push('&gt; Jos\u00e9: again');
  await waitFor(async () => (await readChat(CHAT_SERVER)).length > 3, 5000);

  expect(await readChat(CHAT_SERVER)).toEqual([
    ['José', 'hello'],
    ['Bravo', '(QuickChat) Acknowledged'],
    ['WebAdmin', 'admin text'],
    ['José', 'again'],
  ]);

  const [bucket] = await redis.keys('*');
  const stored = (await redis.lrange(bucket, 0, -1)).map((item) => JSON.parse(item).messageFriendly);
  expect(stored).toContain('again');
  expect(await redis.ttl(bucket)).toBeGreaterThan(0);
}, 15000);

test('marks chat as not ok when WebAdmin rejects the login', async () => {
  const id = '10.5.5.6:7777';
  const chat = { server: webAdmin.url.href, username: 'admin', password: 'wrong', ok: true, enabled: true };
  await new Server({ _id: id, name: 'Locked', chat }).save();

  await waitFor(async () => !(await Server.findById(id).exec())!.chat.ok, 5000);
  await Server.deleteOne({ _id: id }).exec();
}, 10000);

test.each([['websocket'], ['polling']])(
  'Socket.IO over %s sends chat to the game and receives updates',
  async (transport) => {
    const socket = ioClient(APP_URL, { transports: [transport], forceNew: true });
    const events: Record<string, any[]> = { connect: [], 'full-player-count': [], 'chat-message': [] };
    Object.keys(events).forEach((name) => socket.on(name, (data: unknown) => events[name].push(data)));

    await waitFor(() => events.connect.length);

    socket.emit('get-player-count');
    await waitFor(() => events['full-player-count'].length);
    expect(events['full-player-count'][0]).toMatchObject([{ id: SERVER_ID, name: 'Test Arena' }]);

    // Another instance of the app publishes its messages through Redis.
    const message = { id: transport, when: new Date(), user: 'x', message: transport, messageFriendly: transport };
    await redis.publish('chat-message', JSON.stringify({ ...message, server: '10.6.6.6:7777', origin: 'other' }));
    await waitFor(() => events['chat-message'].find((event) => event.id === transport));

    // The first message breaks the name rule, so only the second one reaches the game.
    received.length = 0;
    socket.emit('say', { server: CHAT_SERVER, usr: '<b>', message: 'bad' });
    socket.emit('say', { server: CHAT_SERVER, usr: 'Alpha', message: 'hello game!' });
    await waitFor(() => received.length);

    expect(received.map((body) => Object.fromEntries(body))).toEqual([
      { SendText: 'say Alpha: hello game!', Send: 'Send' },
    ]);
    socket.close();
  },
  15000
);

// The published browser extension uses a Socket.IO 2 client, which speaks protocol version 3.
test('accepts Socket.IO 2 clients', async () => {
  const socket = new WebSocket(`${APP_URL.replace('http', 'ws')}/socket.io/?EIO=3&transport=websocket`);
  const messages: string[] = [];
  socket.onmessage = ({ data }) => messages.push(data);

  await waitFor(() => messages.includes('40'));
  socket.send('42["get-player-count"]');
  await waitFor(() => messages.find((message) => message.startsWith('42["full-player-count",[{"id":"10.1.2.3:7777"')));
  socket.close();
});

import { beforeAll, expect, test } from 'bun:test';

import { Server } from '../src/db';
import { APP_URL, MATCH_ID, OFFLINE_SERVER_ID, seed, SERVER_ID } from './support';

beforeAll(seed);

/** The part of a page that the route renders, without the shared layout. */
function pageContent(html: string) {
  const start = html.indexOf('<div class="container">');
  const end = html.lastIndexOf('</body>');

  return (
    html
      .slice(start, end)
      // News comes from GitHub.
      .replace(/(<h2 id="news">)[^]*<\/table>/, '$1')
      .replace(/<script async defer.*<\/script>/, '')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{2,}/g, '\n')
  );
}

const player = (name: string) => encodeURIComponent(name);

test.each([
  ['home', '/'],
  ['extension', '/extension'],
  ['ticker', '/ticker'],
  ['servers', '/servers'],
  ['server offline', `/server/${OFFLINE_SERVER_ID}`],
  ['players', '/players'],
  ['player', `/player/${player('nw°Alpha')}`],
  ['player without stats', '/player/Charlie'],
  ['personas', '/personas'],
  ['persona', '/persona/alpha'],
  ['matches', '/matches'],
  ['matches last page', '/matches?page=2'],
  ['match', `/matches/${MATCH_ID}`],
  ['search', '/search?name=ALPHA'],
  ['search without a result', '/search?name=nobody'],
])('page: %s', async (_, path) => {
  const response = await fetch(APP_URL + path);

  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(pageContent(await response.text())).toMatchSnapshot();
});

test('home page says when no server is online', async () => {
  await Server.updateMany({}, { $set: { lastseen: new Date(Date.now() - 5 * 60 * 1000) } }).exec();

  try {
    expect(await (await fetch(APP_URL)).text()).toContain('No servers online');
  } finally {
    await seed();
  }
});

test('server page shows the live state and the population chart', async () => {
  const html = await (await fetch(`${APP_URL}/server/${SERVER_ID}?days=99`)).text();

  expect(html).toContain('>Online<');
  expect(html).toContain('in last 30 days');
  expect(html).toContain('Bravo%');
  expect(html).toContain('54 matches');

  const chart = JSON.parse(/id="chartdata"[^>]*>(.*?)<\/span>/.exec(html)![1]);
  expect(Object.values(chart)).toEqual([7]);
});

test('layout has the navigation and the search form', async () => {
  const html = await (await fetch(`${APP_URL}/extension`)).text();

  for (const href of ['/personas', '/players', '/servers', '/matches', '/extension']) {
    expect(html).toContain(`href="${href}"`);
  }

  expect(html).toContain('action="/search"');
});

test('escapes names from game servers', async () => {
  const html = await (await fetch(`${APP_URL}/matches`)).text();

  expect(html).toContain('Test &lt;b&gt;Arena&lt;/b&gt;');
  expect(html).not.toContain('<b>Arena</b>');
});

test('matches sort by players', async () => {
  const { matches, pagination } = (await (await fetch(`${APP_URL}/matches.json?sort=players`)).json()) as any;

  expect(matches[0].numplayers).toBe('2');
  expect(matches[0].id).toBe('5e0000000000000000000002');
  expect(pagination).toEqual({ page: 1, perPage: 50, count: 55, first: 1, last: 2, prev: null, next: 2 });
});

test('match JSON hides IP addresses', async () => {
  const body = await (await fetch(`${APP_URL}/matches/${MATCH_ID}.json`)).text();

  expect(body).not.toContain('192.0.2.10');
  expect(JSON.parse(body)).toMatchSnapshot();
});

test('player JSON lists related nicknames', async () => {
  expect(await (await fetch(`${APP_URL}/player/Alpha.json`)).json()).toEqual({
    relatedNicknames: ['delta'],
    relatedNicknamesString: 'delta',
  });
  expect(await (await fetch(`${APP_URL}/player/nobody.json`)).json()).toEqual({
    relatedNicknames: null,
    relatedNicknamesString: null,
  });
});

test('server JSON endpoints', async () => {
  const servers = (await (await fetch(`${APP_URL}/servers.json`)).json()) as { _id: string }[];
  expect(servers.map((server) => server._id)).toEqual([SERVER_ID, OFFLINE_SERVER_ID]);

  // Only servers seen in the last minute count as live.
  expect(await (await fetch(`${APP_URL}/servers.players.json`)).json()).toEqual([
    { id: SERVER_ID, name: 'Test Arena', players: basicPlayers },
  ]);

  expect(await (await fetch(`${APP_URL}/server/${SERVER_ID}/chat/none`)).json()).toEqual([]);
});

const basicPlayers = [
  { player: 'nw°Alpha', score: '30', team: 'Imperial', ping: '20' },
  { player: 'Bravo%', score: '10', team: 'Phoenix', ping: '40' },
];

test('status, redirect, assets and unknown paths', async () => {
  expect(await (await fetch(`${APP_URL}/status.json`)).json()).toMatchObject({ status: 'ok' });

  const about = await fetch(`${APP_URL}/about`, { redirect: 'manual' });
  expect(about.status).toBe(301);
  expect(about.headers.get('location')).toStartWith('https://tribesrevengeance.net');

  const favicon = await fetch(`${APP_URL}/static/favicon.png`, { headers: { Origin: 'https://example.com' } });
  expect(favicon.status).toBe(200);
  expect(favicon.headers.get('cache-control')).toContain('max-age=31536000');
  expect(favicon.headers.get('access-control-allow-origin')).toBe('*');

  expect((await fetch(`${APP_URL}/nope`)).status).toBe(404);
});

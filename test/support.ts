import { Identity, influx, Match, Player, Server } from '../src/db';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

export const SERVER_ID = '10.1.2.3:7777';
export const OFFLINE_SERVER_ID = '10.1.2.4:7777';
export const MATCH_ID = '5e0000000000000000000001';

/** The app that test/setup.ts starts. */
export const APP_URL = `http://127.0.0.1:${process.env.PORT}`;

export async function waitFor<T>(probe: () => T | Promise<T>, timeoutMs = 3000): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const value = await probe();

    if (value) {
      return value as NonNullable<T>;
    }

    await Bun.sleep(10);
  }

  throw new Error('waitFor timed out');
}

export async function clearDatabase() {
  await Promise.all([Server, Player, Identity, Match].map((model) => (model as typeof Server).deleteMany({})));
}

export const basicReport = {
  ip: '10.1.2.3',
  hostname: 'Test <b>Arena</b>',
  hostport: '7777',
  mapname: 'Feigned Beliefs (VM)',
  mapnamefull: 'mp-vm-feignedbeliefs',
  gametype: 'CTF',
  numplayers: '2',
  maxplayers: '32',
  teamone: 'Imperial',
  teamtwo: 'Phoenix',
  teamonescore: '3',
  teamtwoscore: '1',
  adminname: 'admin',
  adminemail: 'admin@example.com',
  players: [
    { player: 'nw°Alpha', score: '30', team: 'Imperial', ping: '20' },
    { player: 'Bravo%', score: '10', team: 'Phoenix', ping: '40' },
  ],
};

export function reportPlayer(name: string, team: string, score: number) {
  return {
    name,
    team,
    score,
    ip: '192.0.2.10:1234',
    kills: 4,
    deaths: 2,
    offense: 5,
    defense: 6,
    style: 7,
    ping: 20,
    starttime: 0,
    voice: 'voice',
    flagCaptureStat: score / 10,
    statMA: 1,
    statHS: 0,
  };
}

/** Relative times ("3 days ago") stay the same in snapshots because these dates move with the clock. */
export async function seed() {
  await clearDatabase();

  const now = Date.now();
  const player = {
    score: 100,
    kills: 50,
    deaths: 25,
    offense: 10,
    defense: 20,
    style: 30,
    lastserver: SERVER_ID,
    lastTiming: new Date(now),
  };

  await Server.insertMany([
    {
      _id: SERVER_ID,
      name: 'Test Arena',
      adminname: 'admin',
      adminemail: 'admin@example.com',
      country: 'us',
      ip: '10.1.2.3',
      port: 7777,
      minutesonline: 1501,
      maxplayers: 32,
      lastseen: new Date(now),
      lastTiming: new Date(now),
      lastfullreport: new Date(now - 2 * DAY),
      lastdata: basicReport,
    },
    {
      _id: OFFLINE_SERVER_ID,
      name: 'Old Arena',
      country: 'cz',
      ip: '10.1.2.4',
      port: 7777,
      minutesonline: 5,
      lastseen: new Date(now - 3 * DAY),
      lastTiming: new Date(now - 3 * DAY),
    },
  ] as any);

  await Player.insertMany([
    {
      ...player,
      _id: 'nw°Alpha',
      normalizedName: 'alpha',
      ip: '192.0.2.10:1234',
      minutesonline: 600,
      lastseen: new Date(now - 3 * DAY),
      stats: { flagCaptureStat: 12, statMA: 3, StatHighestSpeed: 250 },
    },
    {
      ...player,
      _id: 'Alpha',
      normalizedName: 'alpha',
      ip: '192.0.2.10:9999',
      kills: 5,
      minutesonline: 120,
      lastseen: new Date(now - 4 * DAY),
    },
    {
      ...player,
      _id: 'Bravo%',
      normalizedName: 'bravo',
      ip: '192.0.2.20:1',
      kills: 40,
      minutesonline: 90,
      lastseen: new Date(now - 5 * DAY),
      stats: { flagCaptureStat: 1 },
    },
    {
      ...player,
      _id: 'Charlie',
      normalizedName: 'charlie',
      ip: '192.0.2.10:55',
      score: 1,
      kills: 0,
      deaths: 0,
      minutesonline: 61,
      lastseen: new Date(now - 6 * DAY),
    },
  ] as any);

  await Identity.insertMany([
    {
      ips: {},
      names: { alpha: 20, delta: 15, rare: 2 },
      namesAndIps: ['192.0.2.10', 'alpha', 'delta', 'rare'],
    },
  ] as any);

  await Match.insertMany(
    Array.from({ length: 55 }, (_, index) => ({
      _id: `5e00000000000000000000${(index + 1).toString(16).padStart(2, '0')}`,
      server: index === 54 ? OFFLINE_SERVER_ID : SERVER_ID,
      when: new Date(Date.UTC(2020, 0, 1, 12, 60 - index)),
      numplayers: index === 1 ? 9 : 2,
      basicReport,
      fullReport: {
        port: '7777',
        players: [
          reportPlayer('nw°Alpha', 'Imperial', 30),
          { ...reportPlayer('Bravo%', 'Phoenix', 10), isUntracked: true },
        ],
      },
    })) as any
  );

  // Points from other test files could be in another interval of the chart.
  await influx.query('DELETE FROM population');
  await influx.writePoints([
    {
      measurement: 'population',
      tags: { server: SERVER_ID },
      fields: { players: 7 },
      timestamp: new Date(now - 60 * MINUTE),
    },
  ]);
}

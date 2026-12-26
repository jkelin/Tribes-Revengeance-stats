import { afterAll, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { influx, Match, Player, Server } from '../src/db';
import Events from '../src/events';
import { handleTribesServerData, timePlayer } from '../src/tracker';
import { APP_URL, basicReport, clearDatabase, reportPlayer, waitFor } from './support';

const IP = '8.8.8.8';
const ID = `${IP}:7777`;

// The tracker always writes to the database "tribes", so tests must not let it reach InfluxDB.
const writePoints = spyOn(influx, 'writePoints').mockResolvedValue(undefined);

afterAll(() => mock.restore());

beforeEach(async () => {
  writePoints.mockClear();
  await clearDatabase();
});

describe('server query data', () => {
  const data = () => ({ ...JSON.parse(JSON.stringify(basicReport)), ip: IP });

  test('creates the server and its players, and records the population', async () => {
    const events: any[] = [];
    const subscription = Events.subscribe((event) => events.push(event));
    await handleTribesServerData(data());
    subscription.unsubscribe();

    const server: any = await Server.findById(ID).lean().exec();
    expect(server).toMatchObject({ name: 'Test <b>Arena</b>', port: 7777, country: 'us', minutesonline: 0 });
    expect(server.lastdata.players).toHaveLength(2);
    expect(await Player.countDocuments({ minutesonline: 0 }).exec()).toBe(2);
    expect(events).toMatchObject([{ type: 'player-count-change', data: { server: ID } }]);
    expect(writePoints.mock.calls[0][0]).toEqual([
      { measurement: 'population', fields: { players: '2' }, tags: { server: ID } },
    ] as any);
  });

  test('counts time online once per minute', async () => {
    const lastTiming = new Date(Date.now() - 2 * 60 * 1000);
    await new Server({ _id: ID, minutesonline: 5, lastTiming }).save();
    await new Player({ _id: 'Alpha', minutesonline: 7, lastTiming }).save();

    for (let round = 0; round < 2; round++) {
      await handleTribesServerData(data());
      await timePlayer({ player: 'Alpha' } as any);
    }

    expect((await Server.findById(ID).exec())!.minutesonline).toBe(6);
    expect((await Player.findById('Alpha').exec())!.minutesonline).toBe(8);
  });

  test('ignores a player without a name', async () => {
    await timePlayer({} as any);

    expect(await Player.countDocuments({}).exec()).toBe(0);
  });
});

describe('POST /upload', () => {
  const report = (score = 30, speed = 200) => ({
    port: 7777,
    players: [
      {
        ...reportPlayer('nw°Alpha', 'Imperial', score),
        'StatClasses.StatHighestSpeed': speed,
        'StatClasses.statEBMA': 2,
      },
      reportPlayer('Bravo', 'Phoenix', 10),
    ],
  });

  const upload = (body: unknown) =>
    fetch(`${APP_URL}/upload`, {
      method: 'POST',
      headers: { 'x-forwarded-for': IP },
      body: Buffer.from(JSON.stringify(body), 'latin1').toString('base64'),
    });

  beforeEach(() => new Server({ _id: ID, lastdata: { ...basicReport, ip: IP } }).save());

  test('saves the match and adds up player stats', async () => {
    let expectedMatches = 0;

    for (const speed of [200, 150]) {
      expect(await (await upload(report(30, speed))).text()).toBe('Hello World!');
      expectedMatches++;
      await waitFor(async () => (await Match.countDocuments({}).exec()) === expectedMatches);
    }

    expect(await Player.findById('nw°Alpha').lean().exec()).toMatchObject({
      normalizedName: 'alpha',
      score: 60,
      kills: 8,
      minutesonline: 20,
      lastserver: ID,
      stats: { StatHighestSpeed: 200, statEBMA: 4 },
    });

    const match: any = await Match.findOne({}).lean().exec();
    expect(match).toMatchObject({ server: ID, numplayers: 2, basicReport: { hostname: 'Test <b>Arena</b>' } });
    // MongoDB does not accept dots in field names.
    expect(match.fullReport.players[0]).toMatchObject({ statEBMA: 2, isUntracked: false });
    expect((await Server.findById(ID).exec())!.lastfullreport).toBeInstanceOf(Date);
  });

  test('keeps the match but not the stats of an invalid player', async () => {
    await upload(report(100000));
    const match: any = await waitFor(() => Match.findOne({}).lean().exec());

    expect(match.fullReport.players.map((player: any) => player.isUntracked)).toEqual([true, false]);
    expect(await Player.findById('nw°Alpha').exec()).toBeNull();
    expect(await Player.findById('Bravo').exec()).not.toBeNull();
  });
});

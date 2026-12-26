import { afterAll, expect, mock, spyOn, test } from 'bun:test';
import dgram from 'dgram';

import { Server } from '../src/db';
import * as masterServer from '../src/masterServer';
import { clearDatabase } from './support';

afterAll(() => mock.restore());

// A master server can list any address, so it must not make the app send packets into private networks.
test('queries only public addresses from a master server', async () => {
  await clearDatabase();
  await new Server({ _id: '10.0.0.9:7777', ip: '10.0.0.9', port: 7777 }).save();

  const packets: string[] = [];
  spyOn(dgram.Socket.prototype, 'send').mockImplementation(((_: Buffer, port: number, ip: string) => {
    packets.push(`${ip}:${port}`);
  }) as any);

  const list = spyOn(masterServer, 'fetchServerList').mockResolvedValue([
    { ip: '100.85.26.94', port: 7778 },
    { ip: '10.0.0.5', port: 7778 },
    { ip: '127.0.0.1', port: 7778 },
    { ip: '169.254.169.254', port: 80 },
    { ip: '8.8.8.8', port: 0 },
    { ip: '8.8.8.8', port: 7778 },
    { ip: '1.1.1.1', port: 7782 },
  ]);

  const { queryLiveServers } = await import('../src/serverQuery');
  await queryLiveServers();
  await queryLiveServers();

  // Two hosts, and only one request to each per minute.
  expect(list).toHaveBeenCalledTimes(2);
  expect(packets.sort()).toEqual(['1.1.1.1:7782', '1.1.1.1:7782', '8.8.8.8:7778', '8.8.8.8:7778']);
});

// Bun reports a refused packet as an error event. Without a listener, one dead server stops all queries.
test('a refused packet does not stop the queries', async () => {
  let socket: dgram.Socket | undefined;
  spyOn(dgram.Socket.prototype, 'send').mockImplementation(function (this: dgram.Socket) {
    socket = this;
  } as any);

  const { queryTribesServer } = await import('../src/serverQuery');
  queryTribesServer('8.8.8.8', 7778);

  expect(() => socket!.emit('error', new Error('recvmsg ECONNREFUSED'))).not.toThrow();
});

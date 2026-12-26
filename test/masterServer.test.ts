import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import crypto from 'crypto';
import net from 'net';

import { decryptResponse, fetchServerList, parseServerList } from '../src/masterServer';

// Made with the C implementation in github.com/jkelin/tribes-vengeance-master-server, not with our own code.
const CHALLENGE = 'deadbeef';
const RESPONSE = Buffer.from(
  'eb00008c6f2a4bebe47f12ed063a5e12adfeebbd23e3faf7f309339dbff63b930528e5cd25dc91e7' +
    '81485b639085643d7d68f0b82d60f7158b47c345f4dcfb0b735b4ac199568dde4e1ca9126b20eec1',
  'hex'
);
const SERVERS = [
  { ip: '203.0.113.10', port: 7778 },
  { ip: '203.0.113.11', port: 7779 },
  { ip: '203.0.113.12', port: 8889 },
];

const decrypt = (response: Buffer) => decryptResponse(response, Buffer.from('y3D28k'), Buffer.from(CHALLENGE));

afterEach(() => mock.restore());

test('decrypts and reads a server list', () => {
  expect(parseServerList(decrypt(RESPONSE)!)).toEqual(SERVERS);
});

test('waits for more data at every possible split', () => {
  for (let length = 1; length < RESPONSE.length; length++) {
    const data = decrypt(RESPONSE.subarray(0, length));

    expect(data && parseServerList(data)).toBeUndefined();
  }
});

test('reads an empty list', () => {
  expect(parseServerList(Buffer.from([192, 0, 2, 1, 25, 100, 0, 0, 0, 255, 255, 255, 255]))).toEqual([]);
});

describe('fetchServerList', () => {
  /** Runs a master server that answers every request with the given function. */
  async function withMaster(answer: (socket: net.Socket, request: Buffer) => void, run: (port: number) => unknown) {
    const server = net.createServer((socket) => {
      socket.on('error', () => undefined);
      socket.on('data', (request: Buffer) => answer(socket, request));
    });
    const { promise: listening, resolve } = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', resolve);
    await listening;

    try {
      await run((server.address() as net.AddressInfo).port);
    } finally {
      server.close();
    }
  }

  test('sends the request of the game and reads an answer in parts', async () => {
    spyOn(crypto, 'randomBytes').mockReturnValue(Buffer.from(CHALLENGE, 'hex') as any);
    let received = '';

    await withMaster(
      (socket, request) => {
        received = request.toString('latin1');
        socket.write(RESPONSE.subarray(0, 30));
        setTimeout(() => socket.write(RESPONSE.subarray(30)), 50);
      },
      async (port) => expect(await fetchServerList('127.0.0.1', port)).toEqual(SERVERS)
    );

    expect(received).toBe('\0\x27\0\x01\x03\0\0\0\0tribesv\0tribesv\0deadbeef\0\0\0\0\0\0');
  });

  test('fails if the master server closes the connection', async () => {
    await withMaster(
      (socket) => socket.end('No for gamename'),
      (port) => expect(fetchServerList('127.0.0.1', port)).rejects.toThrow('closed the connection')
    );
  });

  test('fails if the master server is down', async () => {
    await expect(fetchServerList('127.0.0.1', 1)).rejects.toThrow();
  });

  test('fails if the master server does not answer', async () => {
    await withMaster(
      () => undefined,
      (port) => expect(fetchServerList('127.0.0.1', port)).rejects.toThrow('did not answer in time')
    );
  }, 8000);
});

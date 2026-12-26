import crypto from 'crypto';
import net from 'net';

// Client for GameSpy master servers (server browsing version 2, TCP). The game uses the same protocol.
// The master encrypts its answer with a variant of the public domain Sapphire II stream cipher.

const GAME_NAME = 'tribesv';
const GAME_KEY = Buffer.from('y3D28k');
const PORT = 28910;
const TIMEOUT = 5000;
const MAX_RESPONSE_SIZE = 1024 * 1024;

const FLAG_PRIVATE_IP = 2;
const FLAG_ICMP_IP = 8;
const FLAG_PORT = 16;
const FLAG_PRIVATE_PORT = 32;

export interface IServerAddress {
  ip: string;
  port: number;
}

/** Returns a function that decrypts the next bytes of a stream. */
function createDecipher(key: Buffer) {
  const cards = Uint8Array.from({ length: 256 }, (_, i) => i);
  let keySum = 0;
  let keyPosition = 0;

  function nextKeyNumber(limit: number) {
    let mask = 1;
    let attempts = 0;
    let result = 0;

    if (limit === 0) {
      return 0;
    }

    while (mask < limit) {
      mask = mask * 2 + 1;
    }

    do {
      keySum = (cards[keySum] + key[keyPosition++]) % 256;

      if (keyPosition >= key.length) {
        keyPosition = 0;
        keySum = (keySum + key.length) % 256;
      }

      result = keySum % (mask + 1);

      if (++attempts > 11) {
        result %= limit;
      }
    } while (result > limit);

    return result;
  }

  function swap(a: number, b: number) {
    const card = cards[a];
    cards[a] = cards[b];
    cards[b] = card;
  }

  for (let i = 255; i >= 0; i--) {
    swap(i, nextKeyNumber(i));
  }

  let rotor = cards[1];
  let ratchet = cards[3];
  let avalanche = cards[5];
  let lastPlain = cards[7];
  let lastCipher = cards[keySum];

  return (data: Buffer) =>
    Buffer.from(
      data.map((cipher) => {
        ratchet = (ratchet + cards[rotor]) % 256;
        rotor = (rotor + 1) % 256;

        const card = cards[lastCipher];
        cards[lastCipher] = cards[ratchet];
        cards[ratchet] = cards[lastPlain];
        cards[lastPlain] = cards[rotor];
        cards[rotor] = card;
        avalanche = (avalanche + cards[card]) % 256;

        const first = cards[(cards[avalanche] + cards[rotor]) % 256];
        const second = cards[cards[(cards[lastPlain] + cards[lastCipher] + cards[ratchet]) % 256]];

        // tslint:disable-next-line:no-bitwise
        lastPlain = cipher ^ first ^ second;
        lastCipher = cipher;

        return lastPlain;
      })
    );
}

/** Decrypts an answer. Returns undefined while the header is incomplete. */
export function decryptResponse(response: Buffer, gameKey: Buffer, challenge: Buffer) {
  // Header: length of random bytes, random bytes, length of the server challenge, server challenge.
  // tslint:disable:no-bitwise
  const challengeLengthPosition = (response[0] ^ 0xec) + 1;

  if (response.length <= challengeLengthPosition) {
    return undefined;
  }

  const start = challengeLengthPosition + 1;
  const end = start + (response[challengeLengthPosition] ^ 0xea);

  if (response.length < end) {
    return undefined;
  }

  const key = Buffer.from(challenge);

  response.subarray(start, end).forEach((byte, i) => {
    key[(gameKey[i % gameKey.length] * i) % key.length] ^= key[i % key.length] ^ byte;
  });
  // tslint:enable:no-bitwise

  return createDecipher(key)(response.subarray(end));
}

/** Reads the server addresses from a decrypted answer. Returns undefined while the answer is incomplete. */
export function parseServerList(data: Buffer): IServerAddress[] | undefined {
  let position = 0;

  // Throws a RangeError at the end of the data, see below.
  const readByte = () => data.readUInt8(position++);

  const readPort = () => {
    position += 2;
    return data.readUInt16BE(position - 2);
  };

  const readIp = () => [readByte(), readByte(), readByte(), readByte()].join('.');

  const skipText = () => {
    while (readByte() !== 0) {
      // The text ends with a zero.
    }
  };

  try {
    const servers: IServerAddress[] = [];

    readIp(); // Our own address
    const defaultPort = readPort();

    for (let fields = readByte(); fields > 0; fields--) {
      readByte();
      skipText();
    }

    for (let values = readByte(); values > 0; values--) {
      skipText();
    }

    while (true) {
      const flags = readByte();
      const ip = readIp();

      if (flags === 0 && ip === '255.255.255.255') {
        return servers;
      }

      // tslint:disable:no-bitwise
      const port = flags & FLAG_PORT ? readPort() : defaultPort;
      position +=
        (flags & FLAG_PRIVATE_IP ? 4 : 0) + (flags & FLAG_PRIVATE_PORT ? 2 : 0) + (flags & FLAG_ICMP_IP ? 4 : 0);
      // tslint:enable:no-bitwise

      servers.push({ ip, port });
    }
  } catch (error) {
    if (error instanceof RangeError) {
      return undefined;
    }

    throw error;
  }
}

/** Asks a master server for the addresses of all game servers. The ports are query ports, not game ports. */
export function fetchServerList(host: string, port = PORT) {
  return new Promise<IServerAddress[]>((resolve, reject) => {
    const challenge = Buffer.from(crypto.randomBytes(4).toString('hex'));
    const socket = net.connect(port, host);
    let response = Buffer.alloc(0);

    function finish(error?: Error, servers: IServerAddress[] = []) {
      clearTimeout(timer);
      socket.destroy();

      if (error) {
        reject(error);
      } else {
        resolve(servers);
      }
    }

    const timer = setTimeout(() => finish(new Error(`Master server ${host} did not answer in time`)), TIMEOUT);

    socket.on('connect', () => {
      const body = Buffer.concat([
        // Type 0 (server list), protocol version 1, encryption version 3, game version 0
        Buffer.from([0, 1, 3, 0, 0, 0, 0]),
        Buffer.from(`${GAME_NAME}\0${GAME_NAME}\0`),
        challenge,
        // No filter, no fields and no options: only addresses
        Buffer.from([0, 0, 0, 0, 0, 0]),
      ]);
      const length = Buffer.alloc(2);
      length.writeUInt16BE(body.length + length.length, 0);

      socket.write(Buffer.concat([length, body]));
    });

    socket.on('data', (chunk: Buffer) => {
      response = Buffer.concat([response, chunk]);

      const data = decryptResponse(response, GAME_KEY, challenge);
      const servers = data && parseServerList(data);

      if (servers) {
        finish(undefined, servers);
      } else if (response.length > MAX_RESPONSE_SIZE) {
        finish(new Error(`Answer of master server ${host} is too long`));
      }
    });

    socket.on('error', (error) => finish(error));
    socket.on('close', () => finish(new Error(`Master server ${host} closed the connection`)));
  });
}

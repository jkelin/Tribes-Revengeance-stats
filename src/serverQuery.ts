import axios from 'axios';
import dgram from 'dgram';
import http from 'http';
import { shuffle, uniqBy } from 'lodash';
import { Server } from './db';
import { isPublicIp } from './helpers';
import { fetchServerList, IServerAddress } from './masterServer';
import { handleTribesServerData } from './tracker';
import { ITribesServerQueryResponse } from './types';
import { CronJob } from 'cron';

const masterClient = axios.create({
  timeout: 5000,
  httpAgent: new http.Agent({ keepAlive: true }),
  responseType: 'text',
});

const publicIpPromise = masterClient.get('http://ifconfig.me/ip').then((x) => x.data);

const udpSocket = dgram.createSocket('udp4', async (message, remote) => {
  try {
    const remoteIp = isPublicIp(remote.address) ? remote.address : await publicIpPromise;

    const data = parseTribesServerQueryReponse(remoteIp, remote.port - 1, message.toString('utf-8'));
    if (data && data.hostport) {
      await handleTribesServerData(data).catch((er) => console.error('Could not handleTribesServerData for', data));
    }
  } catch (er) {
    console.warn('Error in UDP server response', er);
  }
});

// Bun reports a refused packet here, Node.js does not. Without a listener, one dead server stops all queries.
udpSocket.on('error', (er) => console.warn('Error in UDP server query', er.message));

udpSocket.bind();

// The first one is the host that the game itself uses, so it follows changes of its DNS record.
const masterServers = (process.env.MASTER_SERVERS || 'tribesv.ms15.tribesv.org,master.renwspy.com').split(',');
const MASTER_SERVER_INTERVAL = 60 * 1000;

let masterServerList: IServerAddress[] = [];
let masterServerListTime = 0;

/** Servers from all master servers. Asks them at most once per minute. */
export async function getTribesServersFromMasterServer(): Promise<IServerAddress[]> {
  if (Date.now() < masterServerListTime + MASTER_SERVER_INTERVAL) {
    return masterServerList;
  }

  masterServerListTime = Date.now();

  const lists = await Promise.all(
    masterServers.map((host) =>
      fetchServerList(host.split(':')[0].trim(), Number(host.split(':')[1]) || undefined).catch((er) => {
        console.warn('Could not read servers from master', host, er.message);

        return [];
      })
    )
  );

  masterServerList = uniqBy(lists.flat(), ({ ip, port }) => ip + ':' + port);

  return masterServerList;
}

/** Known servers. They answer queries on the port after the game port. */
export async function getTribesServersFromDb() {
  const servers = await Server.find().select({ ip: 1, port: 1 }).exec();
  return servers.filter((x) => x.ip && x.port).map((x) => ({ ip: x.ip, port: x.port + 1 }));
}

export function parseTribesServerQueryReponse(ip: string, port: number, message: string): ITribesServerQueryResponse {
  const items = message.split('\\');
  items.splice(0, 1);
  const dict = {};
  let name = true;
  let lastName = '';

  items.forEach((item) => {
    if (name) {
      lastName = item;
    } else {
      dict[lastName] = item;
    }
    name = !name;
  });

  const data: Partial<ITribesServerQueryResponse> = {
    ip,
    players: [],
  };

  for (const n in dict) {
    if (n.indexOf('_') !== -1) {
      const splat = n.split('_');
      const itemName = splat[0];
      const index = splat[1];

      // The answer can come from anyone. Another index could change the array itself or make it huge.
      if (!/^[0-9]{1,2}$/.test(index)) {
        continue;
      }

      if (data.players![index] === undefined) {
        data.players![index] = {};
      }
      data.players![index][itemName] = dict[n];
    } else {
      data[n] = dict[n];
    }
  }

  data.ip = ip;
  data.players = data.players!.filter((x) => x);

  return data as ITribesServerQueryResponse;
}

export function queryTribesServer(ip: string, port: number) {
  const message = new Buffer('\\basic\\', 'ascii');

  udpSocket.send(message, port, ip);
}

const REGISTRATION_ATTEMPTS = 4;
const REGISTRATION_ATTEMPT_MS = 500;

/**
 * Returns the server with its last data. Queries it first if it is unknown, and returns null if it does not answer.
 * The address comes from an upload, so anyone can choose it. Only public addresses get packets.
 */
export async function findOrRegisterServer(ip: string, port: number) {
  const id = ip + ':' + port;
  const findServer = () => Server.where('_id', id).ne('lastdata', null).findOne().exec();
  const queryPort = Number(port) + 1;

  let server = await findServer();

  if (server || !isPublicIp(ip) || !(queryPort > 1 && queryPort < 65536)) {
    return server;
  }

  // UDP can lose packets, so ask more than once.
  for (let i = 0; i < REGISTRATION_ATTEMPTS && !server; i++) {
    queryTribesServer(ip, queryPort);
    await new Promise((resolve) => setTimeout(resolve, REGISTRATION_ATTEMPT_MS));
    server = await findServer();
  }

  return server;
}

export async function queryLiveServers() {
  console.debug('Query live servers');
  let servers = await getTribesServersFromMasterServer();

  if (!servers.length) {
    servers = await getTribesServersFromDb();
  }

  console.debug('Query live servers, servers:', servers);

  // A master server can list any address, so never send packets into our own networks.
  //
  // On Bun, a refused packet makes the socket drop the packet after it. A new order each time avoids that
  // a dead server always hides the same live one.
  shuffle(servers)
    .filter((server) => isPublicIp(server.ip) && server.port > 0 && server.port < 65536)
    .forEach((server) => queryTribesServer(server.ip, server.port));
}

export function setupQueryLiveServers() {
  return CronJob.from({
    cronTime: '*/12 * * * * *',
    onTick: queryLiveServers,
    start: true,
    runOnInit: true,
  });
}

import { afterAll, beforeAll } from 'bun:test';
import path from 'path';

/** A port that nothing uses, so that no request can reach another running app. */
function findFreePort() {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  const { port } = probe;
  probe.stop(true);

  return String(port);
}

// Every database here is wiped by the tests. Override the TEST_ variables in CI.
const testEnv = {
  MONGODB: process.env.TEST_MONGODB || 'mongodb://127.0.0.1:27018/tribes_test',
  REDIS: process.env.TEST_REDIS || 'redis://127.0.0.1:6380/1',
  INFLUXDB_HOST: process.env.TEST_INFLUXDB_HOST || '127.0.0.1',
  INFLUXDB_PORT: '8086',
  INFLUXDB_DATABASE: 'tribes_test',
  INFLUXDB_USER: '',
  INFLUXDB_PASSWORD: '',
  SENTRY_DSN: '',
  SENTRY_ENVIRONMENT: '',
  RUN_SERVER_QUERY: 'false',
  RUN_CHAT_QUERY: 'true',
  RUN_DISCORD: 'false',
  MASTER_SERVERS: 'one.invalid,two.invalid',
  PORT: findFreePort(),
  TZ: 'UTC',
};

if (!new URL(testEnv.MONGODB).pathname.endsWith('_test') || new URL(testEnv.REDIS).pathname !== '/1') {
  throw new Error('Tests need a MongoDB database that ends in "_test" and Redis database 1');
}

// Set this before any test imports src/, because src/db.ts reads it on import.
Object.assign(process.env, testEnv);

let app: Bun.Subprocess;

/** Resolves when the stream contains the text and rejects when it ends first. Reads on, so that the process never blocks. */
function waitForOutput(stream: ReadableStream<Uint8Array>, text: string) {
  return new Promise<void>(async (resolve, reject) => {
    const decoder = new TextDecoder();
    let output = '';
    let found = false;

    for await (const chunk of stream) {
      if (!found) {
        output += decoder.decode(chunk, { stream: true });
        found = output.includes(text);

        if (found) {
          resolve();
        }
      }
    }

    reject(new Error(`The app stopped before it was ready. Run "docker compose up -d". Output:\n${output}`));
  });
}

beforeAll(async () => {
  const mongoose = require('mongoose');
  const { influx } = require('../src/db');

  await mongoose.connect(testEnv.MONGODB);
  await mongoose.connection.db.dropDatabase();

  const redis = new Bun.RedisClient(testEnv.REDIS);
  await redis.send('FLUSHDB', []);
  redis.close();

  await influx.dropDatabase(testEnv.INFLUXDB_DATABASE);
  await influx.createDatabase(testEnv.INFLUXDB_DATABASE);

  // The app starts on import, so run the real build in its own process.
  app = Bun.spawn(['bun', 'run', 'start:prod'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, ...testEnv },
    stdout: 'pipe',
    stderr: 'ignore',
  });

  // Wait for the output of this process. An answer on the port could come from another app.
  await waitForOutput(app.stdout as ReadableStream<Uint8Array>, 'App initialized');
}, 20000);

afterAll(async () => {
  app.kill('SIGTERM');
  await app.exited;
  await require('mongoose').disconnect();
});

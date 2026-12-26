import { beforeAll, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import path from 'path';

import { APP_URL, seed, waitFor } from './support';

const EXTENSION = path.join(__dirname, '../browser-extension');

beforeAll(seed);

// Runs the background scripts from the manifest in order, like a browser, but against the test app.
test('the browser extension shows the number of players in its badge', async () => {
  const { background } = JSON.parse(readFileSync(path.join(EXTENSION, 'manifest.json'), 'utf8'));
  const [library, ...scripts] = background.scripts.map((name: string) =>
    readFileSync(path.join(EXTENSION, name), 'utf8')
  );

  // The library adds `io` to the global object, as it does in a browser.
  new Function('exports', 'module', library)();
  const { io } = globalThis as any;
  delete (globalThis as any).io;

  const badge: Record<string, any> = {};
  let socket: any;
  let idleListener: () => void = () => undefined;
  const chrome = {
    browserAction: {
      setBadgeText: ({ text }: any) => (badge.text = text),
      setTitle: ({ title }: any) => (badge.title = title),
      setBadgeBackgroundColor: ({ color }: any) => (badge.color = color),
      onClicked: { addListener: () => undefined },
    },
    tabs: {},
    idle: { onStateChanged: { addListener: (listener: () => void) => (idleListener = listener) } },
  };
  const connect = () => (socket = io(APP_URL, { transports: ['websocket'], forceNew: true }));

  new Function('chrome', 'io', scripts.join('\n'))(chrome, connect);

  await waitFor(() => badge.text);
  expect(badge).toEqual({ text: '2', title: 'Test Arena (2)\n  nw°Alpha\n  Bravo%\n', color: '#aaa' });

  // The extension also asks again when the computer wakes up.
  badge.text = undefined;
  idleListener();
  await waitFor(() => badge.text);
  expect(badge.text).toBe('2');

  // A lost connection must recover and refresh the badge.
  badge.text = undefined;
  socket.io.engine.close();
  await waitFor(() => badge.text, 8000);
  expect(badge.text).toBe('2');
  socket.close();
}, 15000);

import { expect, test } from 'bun:test';

import { connectMongo } from '../src/db';

// See GHSA-qmhq-mh7j-xr7c: the MongoDB driver for this server version does not check SRV records.
test('rejects mongodb+srv connection strings', async () => {
  const original = process.env.MONGODB;
  process.env.MONGODB = 'mongodb+srv://db.invalid/tribes';

  try {
    await expect(connectMongo()).rejects.toThrow('mongodb+srv');
  } finally {
    process.env.MONGODB = original;
  }
});

import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { MongoClient } from 'mongodb';

export const empty = () => ({ users: [], sessions: [], spaces: [], messages: [], tasks: [], files: [], joinRequests: [] });
export async function openStore(dir) {
  await mkdir(dir, { recursive: true });
  await mkdir(path.join(dir, 'uploads'), { recursive: true });
  const filename = path.join(dir, 'state.json');
  let db, client, state;
  if (process.env.MONGODB_URI) {
    client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    await client.connect();
    db = client.db(process.env.MONGODB_DB || 'collabspace_secure').collection('application');
    state = (await db.findOne({ _id: 'state' }))?.data || empty();
  } else {
    try { state = JSON.parse(await readFile(filename, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; state = empty(); }
  }
  state.joinRequests ??= [];
  let tail = Promise.resolve();
  function save() {
    const snapshot = JSON.stringify(state);
    const next = tail.catch(() => {}).then(async () => {
      if (db) await db.replaceOne({ _id: 'state' }, { _id: 'state', data: JSON.parse(snapshot) }, { upsert: true });
      else { await writeFile(filename + '.tmp', snapshot, { mode: 0o600 }); await rename(filename + '.tmp', filename); }
    });
    tail = next;
    return next;
  }
  return { state, save, kind: db ? 'MongoDB' : 'Local JSON', close: async () => { await tail; await client?.close(); } };
}

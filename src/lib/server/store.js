// The account database: one JSON file plus a folder of encrypted uploads, inside AUTH_DATA_DIR (default ./.data, keep it out of git).
// It is deliberately small so that it is easy to replace: a database version only has to provide transaction(), saveBlob(),
// readBlob() and deleteBlob(). Suitable for development and a single server; not for serverless or several instances.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dataDir } from './config.js';

const EMPTY = () => ({ users: {}, sessions: {}, codes: {}, resets: {} });
const file = () => path.join(/* turbopackIgnore: true */ dataDir(), 'accounts.json');
const blobPath = (id) => {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('bad blob id');
  return path.join(/* turbopackIgnore: true */ dataDir(), 'uploads', `${id}.bin`);
};

async function load() {
  try { return { ...EMPTY(), ...JSON.parse(await readFile(file(), 'utf8')) }; } catch (e) { if (e.code === 'ENOENT') return EMPTY(); throw e; }
}

async function save(db) {
  await mkdir(dataDir(), { recursive: true, mode: 0o700 });
  const tmp = `${file()}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(db), { mode: 0o600 });
  await rename(tmp, file());
}

// One transaction at a time within this process. Return value of `work` is passed through; a thrown error saves nothing.
// Kept on globalThis because a bundler may load this module once per route.
const queue = () => (globalThis.__vwStoreQueue ||= { tail: Promise.resolve() });
export function transaction(work, { write = true } = {}) {
  const q = queue();
  const run = q.tail.then(async () => {
    const db = await load();
    const result = await work(db);
    if (write) await save(db);
    return result;
  });
  q.tail = run.catch(() => {});
  return run;
}
export const read = (work) => transaction(work, { write: false });

export async function saveBlob(buffer) {
  const id = randomUUID();
  await mkdir(path.dirname(blobPath(id)), { recursive: true, mode: 0o700 });
  await writeFile(blobPath(id), buffer, { mode: 0o600, flag: 'wx' });
  return id;
}
export const readBlob = (id) => readFile(blobPath(id));
export const deleteBlob = (id) => rm(blobPath(id), { force: true });

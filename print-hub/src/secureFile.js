// Small, durable JSON files with restricted permissions (identity, machine
// credential). Writes are atomic (temp file + fsync + rename + directory
// fsync) so a power cut never leaves a half-written credential.
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';

export function ensurePrivateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if ((statSync(dir).mode & 0o077) !== 0) chmodSync(dir, 0o700);
}

function fsyncDir(dir) {
  try {
    const fd = openSync(dir, 'r');
    try { fsyncSync(fd); } finally { closeSync(fd); }
  } catch { /* not supported on every filesystem */ }
}

export function writeSecureJson(file, value) {
  ensurePrivateDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = openSync(tmp, 'w', 0o600);
  try {
    writeSync(fd, `${JSON.stringify(value, null, 2)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
  fsyncDir(path.dirname(file));
}

/** Returns null when the file does not exist; throws when it exists but is unreadable. */
export function readSecureJson(file) {
  if (!existsSync(file)) return null;
  if ((statSync(file).mode & 0o077) !== 0) chmodSync(file, 0o600); // tighten anything copied in loosely
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function removeFile(file) {
  rmSync(file, { force: true });
  fsyncDir(path.dirname(file));
}

export function fileMode(file) {
  return statSync(file).mode & 0o777;
}

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { releaseOwnedCacheLockFile } from '../../lib/engine/owned_cache_lock';
import { ExitFailedError } from '../../lib/errors';
import { getRepoRootPathPrecondition } from '../../lib/preconditions';
import { cuteString } from '../../lib/utils/cute_string';

const lockSchema = z
  .object({
    timestamp: z.number().int().positive(),
    pid: z.number().int().positive(),
  })
  .strict();

export function releaseInterruptedArchiveLock(archive: string): void {
  releaseProvenLock(cacheLockPath(), archive);
}

function releaseProvenLock(lock: string, archive: string): void {
  if (!fs.lstatSync(lock, { throwIfNoEntry: false })?.isFile()) return;
  const bytes = fs.readFileSync(lock, 'utf8');
  let value: unknown;
  try {
    value = JSON.parse(bytes);
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw error;
  }
  const identity = lockSchema.safeParse(value);
  const proof = archiveLockProof(lock, archive, bytes);
  if (identity.success && sameLock(lock, proof) && isDead(identity.data.pid)) {
    releaseOwnedCacheLockFile(lock, identity.data.pid, bytes);
    if (!sameLock(lock, proof)) {
      releaseOwnedCacheLockFile(proof, identity.data.pid, bytes);
    }
  }
}

export async function withArchiveLock(
  archive: string,
  action: () => Promise<void>
): Promise<void> {
  const lock = cacheLockPath();
  releaseProvenLock(lock, archive);
  const bytes = cuteString({ timestamp: Date.now(), pid: process.pid });
  const proof = archiveLockProof(lock, archive, bytes);
  fs.writeFileSync(proof, bytes, { flag: 'wx', mode: 0o600 });
  try {
    // Publishing both names for the same inode proves ownership even if the process dies after acquisition.
    try {
      fs.linkSync(proof, lock);
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'EEXIST'
      ) {
        throw new ExitFailedError(
          'Another operation holds the cache lock; archive state is unchanged.'
        );
      }
      throw error;
    }
    await action();
  } finally {
    if (sameLock(lock, proof)) {
      releaseOwnedCacheLockFile(lock, process.pid, bytes);
    }
    releaseOwnedCacheLockFile(proof, process.pid, bytes);
  }
}

function cacheLockPath(): string {
  return path.join(getRepoRootPathPrecondition(), '.graphite_cache_lock');
}

function archiveLockProof(
  lock: string,
  archive: string,
  bytes: string
): string {
  const identity = createHash('sha256')
    .update(archive)
    .update('\0')
    .update(bytes)
    .digest('hex');
  return path.join(
    path.dirname(lock),
    `.anthracite_sync_archive_lock-${identity}`
  );
}

function sameLock(lock: string, proof: string): boolean {
  const current = fs.lstatSync(lock, { throwIfNoEntry: false });
  const owner = fs.lstatSync(proof, { throwIfNoEntry: false });
  return (
    !!current?.isFile() &&
    !!owner?.isFile() &&
    current.dev === owner.dev &&
    current.ino === owner.ino
  );
}

function isDead(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ESRCH';
  }
}

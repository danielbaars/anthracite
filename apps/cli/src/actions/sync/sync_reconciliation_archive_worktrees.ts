import { ChildProcessWithoutNullStreams, spawn } from 'child_process';
import { ExitFailedError } from '../../lib/errors';
import {
  archiveGit,
  assertArchiveAvailable,
} from './sync_reconciliation_archive_plan';

type HeadGuard = {
  readonly ready: Promise<void>;
  readonly closed: Promise<void>;
  readonly process: ChildProcessWithoutNullStreams;
};

export async function withArchiveWorktreeHeads(
  action: (recheckWorktrees: () => void) => void
): Promise<void> {
  const directories = assertArchiveAvailable();
  const worktrees = directories.map((directory) => ({
    directory,
    head: archiveGit(['--git-dir', directory, 'rev-parse', '--verify', 'HEAD']),
  }));
  const guards = worktrees.map(({ directory, head }) =>
    prepareHeadGuard(directory, head)
  );
  try {
    await Promise.all(guards.map(({ ready }) => ready));
    const recheck = (): void => {
      if (
        JSON.stringify(assertArchiveAvailable()) !== JSON.stringify(directories)
      ) {
        throw new ExitFailedError(
          'Linked worktrees changed while preparing the archive. Inspect a fresh plan.'
        );
      }
    };
    recheck();
    action(recheck);
  } finally {
    for (const guard of guards) guard.process.stdin.end();
    await Promise.all(guards.map(({ closed }) => closed));
  }
}

function prepareHeadGuard(directory: string, head: string): HeadGuard {
  const git = spawn('git', [
    '--git-dir',
    directory,
    '-c',
    'core.hooksPath=/dev/null',
    'update-ref',
    '--no-deref',
    '--stdin',
  ]);
  const closed = new Promise<void>((resolve) => {
    git.once('close', () => resolve());
  });
  const ready = new Promise<void>((resolve, reject) => {
    const refuse = (): void =>
      reject(
        new ExitFailedError(`Could not guard HEAD in worktree ${directory}.`)
      );
    let output = '';
    git.stdout.setEncoding('utf8');
    git.stdout.on('data', (chunk: string) => {
      output += chunk;
      if (output.includes('prepare: ok\n')) resolve();
    });
    git.stderr.resume();
    git.once('error', refuse);
    git.once('close', refuse);
    git.stdin.on('error', refuse);
    // Keep Git's prepared transaction open for the destructive ref updates.
    git.stdin.write(`start\nverify HEAD ${head}\nprepare\n`);
  });
  return { ready, closed, process: git };
}

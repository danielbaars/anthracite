import { ChildProcessWithoutNullStreams, spawn } from 'child_process';
import { ExitFailedError } from '../../lib/errors';
import {
  archiveGit,
  assertArchiveAvailable,
} from './sync_reconciliation_archive_plan';

type PreparedRefUpdate = {
  readonly ready: Promise<void>;
  readonly closed: Promise<number | null>;
  readonly committed: () => boolean;
  readonly failure: () => ExitFailedError;
  readonly process: ChildProcessWithoutNullStreams;
};

export async function withArchiveWorktreeHeads(
  action: (recheckWorktrees: () => void) => Promise<void>
): Promise<void> {
  const directories = assertArchiveAvailable();
  const worktrees = directories.map((directory) => ({
    directory,
    head: archiveGit(['--git-dir', directory, 'rev-parse', '--verify', 'HEAD']),
  }));
  const guards = worktrees.map(({ directory, head }) =>
    prepareRefUpdate(['--git-dir', directory], ['verify HEAD ' + head], {
      separator: '\n',
      message: `Could not guard HEAD in worktree ${directory}.`,
    })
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
    await action(recheck);
  } finally {
    for (const guard of guards) guard.process.stdin.end();
    await Promise.all(guards.map(({ closed }) => closed));
  }
}

export async function commitPreparedArchiveRefs(
  updates: readonly string[],
  recheck: () => void
): Promise<void> {
  const update = prepareRefUpdate(['--no-replace-objects'], updates, {
    separator: '\0',
    message: 'Could not commit the guarded archive references.',
  });
  try {
    await update.ready;
    recheck();
    update.process.stdin.end('commit\0');
    if ((await update.closed) !== 0 || !update.committed())
      throw update.failure();
  } finally {
    update.process.stdin.end();
    await update.closed;
  }
}

function prepareRefUpdate(
  gitOptions: readonly string[],
  updates: readonly string[],
  options: { readonly separator: '\n' | '\0'; readonly message: string }
): PreparedRefUpdate {
  const { separator, message } = options;
  const git = spawn(
    'git',
    [
      ...gitOptions,
      '-c',
      'core.hooksPath=/dev/null',
      'update-ref',
      '--no-deref',
      '--stdin',
      ...(separator === '\0' ? ['-z'] : []),
    ],
    { env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' } }
  );
  let diagnostic = '';
  let output = '';
  git.stderr.setEncoding('utf8');
  git.stderr.on('data', (chunk: string) => {
    diagnostic += chunk;
  });
  const failure = (): ExitFailedError =>
    new ExitFailedError([message, diagnostic.trim()].filter(Boolean).join(' '));
  const closed = new Promise<number | null>((resolve) => {
    git.once('close', resolve);
  });
  const ready = new Promise<void>((resolve, reject) => {
    const refuse = (): void => reject(failure());
    git.stdout.setEncoding('utf8');
    git.stdout.on('data', (chunk: string) => {
      output += chunk;
      if (output.includes('prepare: ok\n')) resolve();
    });
    git.once('error', refuse);
    git.once('close', refuse);
    git.stdin.on('error', refuse);
    // Keep Git's prepared transaction open while checking the worktrees.
    const normalized = updates.map((update) =>
      update.endsWith(separator) ? update : update + separator
    );
    git.stdin.write(
      `start${separator}${normalized.join('')}prepare${separator}`
    );
  });
  return {
    ready,
    closed,
    committed: () => output.includes('commit: ok\n'),
    process: git,
    failure,
  };
}

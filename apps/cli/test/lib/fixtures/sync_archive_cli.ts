import fs from 'fs-extra';
import { FrozenGetFixture } from './frozen_get_cli';

/** Use ordinary sync to produce the retained entry before testing its archive. */
export function prepareSyncArchive(
  fixture: FrozenGetFixture,
  options?: { readonly dependent?: boolean; readonly survivor?: string }
): string {
  const survivor = options?.survivor ?? 'child';
  const previousParents = { parent: 'main', child: 'parent' };
  if (survivor !== 'child') {
    fixture.git(fixture.producer, 'branch', survivor, 'child');
    fixture.git(fixture.producer, 'push', 'origin', survivor);
    fs.writeJsonSync(fixture.prs, { ...previousParents, [survivor]: 'parent' });
  }
  fixture.ok('get', survivor, '--unfrozen');
  fixture.ok('sync', '--no-pull', '--no-delete', '--no-restack');
  if (options?.dependent) fixture.ok('create', 'dependent', '--onto', survivor);
  fixture.ok('checkout', survivor);
  const local = fixture.commit(fixture.consumer, 'local.txt', 'local work');
  fixture.git(fixture.producer, 'switch', 'parent');
  fixture.commit(fixture.producer, 'parent.txt', 'published parent revision');
  fixture.git(fixture.producer, 'switch', 'main');
  fixture.git(fixture.producer, 'cherry-pick', 'parent~1', 'parent');
  fixture.git(
    fixture.producer,
    'rebase',
    '--onto',
    'main',
    fixture.oldParent,
    survivor
  );
  fixture.git(fixture.producer, 'push', '--force', 'origin', 'main', survivor);
  fixture.git(fixture.remote, 'update-ref', '-d', 'refs/heads/parent');
  fs.writeJsonSync(fixture.prs, { ...previousParents, [survivor]: 'main' });
  fs.writeJsonSync(fixture.identities, {
    prOverrides: { parent: { state: 'MERGED' } },
  });
  fixture.ok('sync', '--no-delete', '--no-restack');
  fixture.ok('checkout', 'main');
  return local;
}

export function prepareIndependentSyncArchive(
  fixture: FrozenGetFixture
): string {
  fixture.git(fixture.producer, 'switch', '-c', 'independent-parent', 'main');
  const former = fixture.commit(
    fixture.producer,
    'independent-parent.txt',
    'independent parent'
  );
  fixture.git(fixture.producer, 'switch', '-c', 'independent-child');
  fixture.commit(
    fixture.producer,
    'independent-child.txt',
    'independent child'
  );
  fixture.git(
    fixture.producer,
    'push',
    'origin',
    'independent-parent',
    'independent-child'
  );
  fs.writeJsonSync(fixture.prs, {
    parent: 'main',
    child: 'main',
    'independent-parent': 'main',
    'independent-child': 'independent-parent',
  });
  fixture.ok('get', 'independent-child', '--unfrozen');
  fixture.ok('sync', '--no-pull', '--no-delete', '--no-restack');
  fixture.ok('checkout', 'independent-child');
  const local = fixture.commit(
    fixture.consumer,
    'independent-local.txt',
    'independent local work'
  );
  fixture.git(fixture.producer, 'switch', 'independent-parent');
  fixture.commit(
    fixture.producer,
    'independent-parent.txt',
    'published independent parent revision'
  );
  fixture.git(fixture.producer, 'switch', 'main');
  fixture.git(
    fixture.producer,
    'cherry-pick',
    'independent-parent~1',
    'independent-parent'
  );
  fixture.git(
    fixture.producer,
    'rebase',
    '--onto',
    'main',
    former,
    'independent-child'
  );
  fixture.git(
    fixture.producer,
    'push',
    '--force',
    'origin',
    'main',
    'independent-child'
  );
  fixture.git(
    fixture.remote,
    'update-ref',
    '-d',
    'refs/heads/independent-parent'
  );
  fs.writeJsonSync(fixture.prs, {
    parent: 'main',
    child: 'main',
    'independent-parent': 'main',
    'independent-child': 'main',
  });
  fs.writeJsonSync(fixture.identities, {
    prOverrides: {
      parent: { state: 'MERGED' },
      'independent-parent': { state: 'MERGED' },
    },
  });
  fixture.ok('sync', '--no-delete', '--no-restack');
  fixture.ok('checkout', 'main');
  return local;
}

/** Proxy ref transactions without closing stdin between prepare and commit. */
export function writeArchiveTransactionShim(
  file: string,
  phases: {
    readonly beforePrepare?: string;
    readonly afterPrepare?: string;
    readonly beforeCommit?: string;
    readonly afterCommit?: string;
  }
): void {
  fs.writeFileSync(
    file,
    `#!${process.execPath}
const fs = require('fs');
const child = require('child_process');
const args = process.argv.slice(2);
if (!args.includes('update-ref') || !args.includes('-z') || !args.includes('--no-deref') || args.includes('--git-dir')) {
  process.exit(child.spawnSync('/usr/bin/git', args, {stdio:'inherit'}).status ?? 1);
}
let native, input = '', remaining = '', output = '', prepared = false, ended = false;
function flush() {
  if (!prepared) return;
  if (remaining.includes('commit\\0')) { ${phases.beforeCommit ?? ''} }
  if (remaining) native.stdin.write(remaining);
  remaining = '';
  if (ended) native.stdin.end();
}
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  remaining += chunk;
  if (!native) {
    const boundary = remaining.indexOf('\\0prepare\\0');
    if (boundary < 0) return;
    const end = boundary + '\\0prepare\\0'.length;
    input = remaining.slice(0, end);
    remaining = remaining.slice(end);
    ${phases.beforePrepare ?? ''}
    native = child.spawn('/usr/bin/git', args, {stdio:['pipe','pipe','inherit']});
    native.stdin.on('error', () => {});
    native.on('close', status => {
      if (status === 0 && output.includes('commit: ok\\n')) { ${
        phases.afterCommit ?? ''
      } }
      process.exit(status ?? 1);
    });
    native.stdout.setEncoding('utf8');
    native.stdout.on('data', chunk => {
      output += chunk;
      if (!prepared && output.includes('prepare: ok\\n')) {
        prepared = true;
        ${phases.afterPrepare ?? ''}
      }
      process.stdout.write(chunk);
      flush();
    });
    native.stdin.write(input);
  }
  flush();
});
process.stdin.on('end', () => {
  ended = true;
  if (!native) process.exit(1);
  flush();
});
`,
    { mode: 0o755 }
  );
}

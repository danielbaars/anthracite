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

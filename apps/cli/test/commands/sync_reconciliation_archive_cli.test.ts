import { expect } from 'chai';
import fs from 'fs-extra';
import path from 'path';
import { FrozenGetFixture } from '../lib/fixtures/frozen_get_cli';
import {
  prepareIndependentSyncArchive,
  prepareSyncArchive,
} from '../lib/fixtures/sync_archive_cli';

// eslint-disable-next-line max-lines-per-function
describe('sync CLI reconciliation archive', function () {
  this.timeout(120000);

  it('previews and archives the exact local tips without changing unrelated work or contacting GitHub', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const local = prepareSyncArchive(fixture);
      const remote = fixture.git(fixture.remote, 'show-ref');
      const calls = fs.readFileSync(fixture.ghCalls, 'utf8');
      const main = fixture.git(fixture.consumer, 'rev-parse', 'main');
      const localFile = path.join(fixture.consumer, 'main.txt');
      fs.writeFileSync(localFile, 'staged\n');
      fixture.git(fixture.consumer, 'add', 'main.txt');
      fs.writeFileSync(localFile, 'unstaged\n');
      const stages = fixture.git(fixture.consumer, 'ls-files', '--stage');
      const before = fixture.observe();
      const refs = fixture.git(fixture.consumer, 'show-ref');
      const childMetadata = fixture.git(
        fixture.consumer,
        'cat-file',
        'blob',
        'refs/branch-metadata/child'
      );
      const parentMetadata = fixture.git(
        fixture.consumer,
        'cat-file',
        'blob',
        'refs/branch-metadata/parent'
      );

      const preview = fixture.ok(
        'sync',
        '--archive-reconciliation',
        'child',
        '--dry-run'
      );
      expect(preview.output).to.include('child').and.include('parent');
      expect(preview.output).to.include('archive/reconciliation/');
      expect(fixture.observe()).to.deep.equal(before);
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(refs);

      const result = fixture.ok(
        'sync',
        '--archive-reconciliation',
        'child',
        '--yes'
      );
      expect(result.output).to.include('Archived reconciliation');
      const survivor = result.output.match(
        /archive\/reconciliation\/[^\s]+\/survivor/u
      )?.[0];
      const parent = result.output.match(
        /archive\/reconciliation\/[^\s]+\/former-parent/u
      )?.[0];
      expect(survivor).to.be.a('string');
      expect(parent).to.be.a('string');
      fixture.assertTip(survivor ?? '', local);
      fixture.assertTip(parent ?? '', fixture.oldParent);
      const record = result.output.match(
        /refs\/gt-metadata\/sync-reconciliation-archive\/[^\s]+\/record/u
      )?.[0];
      expect(record).to.be.a('string');
      const archive = record?.slice(0, -'/record'.length);
      expect(
        fixture.git(
          fixture.consumer,
          'cat-file',
          'blob',
          `${archive}/survivor-metadata`
        )
      ).to.equal(childMetadata);
      expect(
        fixture.git(
          fixture.consumer,
          'cat-file',
          'blob',
          `${archive}/former-parent-metadata`
        )
      ).to.equal(parentMetadata);
      expect(
        fixture.git(fixture.consumer, 'cat-file', 'blob', record ?? '')
      ).to.include(`"head":"${local}"`);
      expect(
        fixture.git(fixture.consumer, 'branch', '--list', 'child', 'parent')
      ).to.equal('');
      expect(fixture.ok('log', 'short').output).not.to.include(
        'Pending reconciliation'
      );
      expect(fixture.git(fixture.consumer, 'rev-parse', 'HEAD')).to.equal(main);
      expect(
        fixture.git(fixture.consumer, 'branch', '--show-current')
      ).to.equal('main');
      expect(fixture.git(fixture.consumer, 'ls-files', '--stage')).to.equal(
        stages
      );
      expect(fs.readFileSync(localFile, 'utf8')).to.equal('unstaged\n');
      expect(fixture.git(fixture.remote, 'show-ref')).to.equal(remote);
      expect(fs.readFileSync(fixture.ghCalls, 'utf8')).to.equal(calls);
    } finally {
      fixture.cleanup();
    }
  });

  it('keeps an independent pending entry and refuses ambiguous consent without changing either case', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      prepareSyncArchive(fixture);
      const other = prepareIndependentSyncArchive(fixture);
      const refs = fixture.git(fixture.consumer, 'show-ref');
      const flags = ['sync', '--archive-reconciliation', 'child'];
      const noninteractive = fixture.run(flags);
      expect(noninteractive.status).to.equal(1);
      expect(noninteractive.output).to.include('Specify --yes');
      const force = fixture.run([...flags, '--force']);
      expect(force.status).to.equal(1);
      expect(force.output).to.include('cannot be combined');
      const archiveOnlyFlag = fixture.run(['sync', '--no-dry-run']);
      expect(archiveOnlyFlag.status).to.equal(1);
      expect(archiveOnlyFlag.output).to.include(
        'require --archive-reconciliation'
      );
      const wrongBranch = fixture.run([
        'sync',
        '--archive-reconciliation',
        'parent',
        '--yes',
      ]);
      expect(wrongBranch.status).to.equal(1);
      const aborted = fixture.run(flags, true, [
        { prompt: 'Archive these two local branches?', input: 'n\r' },
      ]);
      expect(aborted.status, aborted.output).to.equal(0);
      expect(aborted.output).to.include('Archive cancelled');
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(refs);

      fixture.ok(...flags, '--yes');
      fixture.assertTip('independent-child', other);
      const log = fixture.ok('log', 'short').output;
      expect(log).to.include('independent-child (PR #4)');
      expect(log).not.to.include('child (PR #2)');
      const protectedBranch = fixture.run([
        'delete',
        'independent-child',
        '--force',
      ]);
      expect(protectedBranch.status).to.equal(1);
      expect(protectedBranch.output).to.include('pending reconciliation');
    } finally {
      fixture.cleanup();
    }
  });

  it('names dependencies and worktree conflicts while leaving the complete retained case available', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      prepareSyncArchive(fixture, { dependent: true });
      const refs = fixture.git(fixture.consumer, 'show-ref');
      const flags = ['sync', '--archive-reconciliation', 'child', '--yes'];
      const dependent = fixture.run(flags);
      expect(dependent.status).to.equal(1);
      expect(dependent.output).to.include('dependent branches dependent');
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(refs);

      const occupied = path.join(fixture.root, 'checked-out');
      fixture.git(fixture.consumer, 'worktree', 'add', occupied, 'parent');
      const busy = fixture.run(flags);
      expect(busy.status).to.equal(1);
      expect(busy.output)
        .to.include('checked out in worktree')
        .and.include('checked-out');
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(refs);
    } finally {
      fixture.cleanup();
    }
  });

  it('refuses late ref changes at the confirmation boundary', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const local = prepareSyncArchive(fixture);
      const main = fixture.git(fixture.consumer, 'rev-parse', 'main');
      const before = fixture.git(
        fixture.consumer,
        'for-each-ref',
        'refs/gt-metadata/sync-reconciliation'
      );
      const result = fixture.run(
        ['sync', '--archive-reconciliation', 'child'],
        true,
        [
          {
            prompt: 'Archive these two local branches?',
            input: 'y\r',
            beforeInput: ['git', 'update-ref', 'refs/heads/child', main, local],
          },
        ]
      );
      expect(result.status, result.output).to.equal(1);
      expect(result.output).to.include(
        'Original branch child is missing or changed'
      );
      fixture.assertTip('child', main);
      fixture.assertTip('parent', fixture.oldParent);
      expect(
        fixture.git(fixture.consumer, 'for-each-ref', 'refs/heads/archive')
      ).to.equal('');
      expect(
        fixture.git(
          fixture.consumer,
          'for-each-ref',
          'refs/gt-metadata/sync-reconciliation'
        )
      ).to.equal(before);
    } finally {
      fixture.cleanup();
    }
  });

  it('preserves active operations in linked worktrees even when neither archive branch is checked out', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      prepareSyncArchive(fixture);
      const worktree = path.join(fixture.root, 'active-worktree');
      fixture.git(
        fixture.consumer,
        'worktree',
        'add',
        '--detach',
        worktree,
        'main'
      );
      fixture.commit(worktree, 'parent.txt', 'competing parent data');
      expect(() =>
        fixture.git(worktree, 'cherry-pick', fixture.oldParent)
      ).to.throw();
      const before = fixture.git(fixture.consumer, 'show-ref');
      const conflict = fixture.git(worktree, 'ls-files', '--unmerged');
      expect(conflict).to.include('parent.txt');
      const result = fixture.run([
        'sync',
        '--archive-reconciliation',
        'child',
        '--yes',
      ]);
      expect(result.status).to.equal(1);
      expect(result.output).to.include(
        'Active Git operation (CHERRY_PICK_HEAD)'
      );
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(before);
      expect(fixture.git(worktree, 'ls-files', '--unmerged')).to.equal(
        conflict
      );
    } finally {
      fixture.cleanup();
    }
  });

  it('refuses colliding archive names and missing pins before retiring live refs', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const local = prepareSyncArchive(fixture);
      const flags = ['sync', '--archive-reconciliation', 'child'];
      const preview = fixture.ok(...flags, '--dry-run');
      const destination = preview.output.match(
        /archive\/reconciliation\/[^\s]+\/survivor/u
      )?.[0];
      expect(destination).to.be.a('string');
      const collision = `refs/heads/${destination}`;
      fixture.git(fixture.consumer, 'update-ref', collision, 'main');
      const occupied = fixture.git(fixture.consumer, 'show-ref');
      const refused = fixture.run([...flags, '--yes']);
      expect(refused.status).to.equal(1);
      expect(refused.output).to.include('Archive reference already exists');
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(occupied);

      fixture.git(fixture.consumer, 'update-ref', '-d', collision);
      fixture.git(
        fixture.consumer,
        'update-ref',
        '-d',
        `refs/gt-metadata/sync-reconciliation/commits/${local}`
      );
      const missing = fixture.git(fixture.consumer, 'show-ref');
      const missingEvidence = fixture.run([...flags, '--yes']);
      expect(missingEvidence.status).to.equal(1);
      expect(missingEvidence.output).to.include(
        'Missing or changed pinned evidence'
      );
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(missing);
    } finally {
      fixture.cleanup();
    }
  });
});

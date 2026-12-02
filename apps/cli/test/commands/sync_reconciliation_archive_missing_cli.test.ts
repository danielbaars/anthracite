import { expect } from 'chai';
import { FrozenGetFixture } from '../lib/fixtures/frozen_get_cli';
import {
  prepareIndependentSyncArchive,
  prepareSyncArchive,
} from '../lib/fixtures/sync_archive_cli';

const archiveChild = ['sync', '--archive-reconciliation', 'child'];

function captureRef(fixture: FrozenGetFixture, ref: string): string {
  return fixture.git(fixture.consumer, 'rev-parse', '--verify', ref);
}

// eslint-disable-next-line max-lines-per-function
describe('sync CLI archiving missing reconciliation branches', function () {
  this.timeout(120000);

  for (const { branches, missing } of [
    { branches: 'the survivor', missing: ['child'] },
    { branches: 'the former parent', missing: ['parent'] },
    { branches: 'both branches', missing: ['child', 'parent'] },
  ]) {
    it(`previews and archives reconciliation after manually deleting ${branches}`, () => {
      const fixture = new FrozenGetFixture(false);
      try {
        const local = prepareSyncArchive(fixture);
        const survivorMetadata = captureRef(
          fixture,
          'refs/branch-metadata/child'
        );
        const formerParentMetadata = captureRef(
          fixture,
          'refs/branch-metadata/parent'
        );
        if (missing.length === 2) {
          prepareIndependentSyncArchive(fixture);
          fixture.git(
            fixture.consumer,
            'update-ref',
            '-d',
            'refs/branch-metadata/child'
          );
        }
        fixture.git(fixture.consumer, 'branch', '-D', ...missing);
        const before = fixture.git(fixture.consumer, 'show-ref');
        const checkout = captureRef(fixture, 'HEAD');
        const remote = fixture.git(fixture.remote, 'show-ref');

        const preview = fixture.ok(...archiveChild, '--dry-run');
        for (const name of missing)
          expect(preview.output).to.include(
            `Already missing: refs/heads/${name}`
          );
        const present = ['child', 'parent'].find(
          (name) => !missing.includes(name)
        );
        if (present)
          expect(preview.output).to.include(`Retire refs/heads/${present}`);
        expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(before);

        const result = fixture.ok(...archiveChild, '--yes');
        const survivor = result.output.match(
          /archive\/reconciliation\/[^\s]+\/survivor/u
        )?.[0];
        const formerParent = result.output.match(
          /archive\/reconciliation\/[^\s]+\/former-parent/u
        )?.[0];
        const record = result.output.match(
          /refs\/gt-metadata\/sync-reconciliation-archive\/[^\s]+\/record/u
        )?.[0];
        expect(survivor).to.be.a('string');
        expect(formerParent).to.be.a('string');
        expect(record).to.be.a('string');
        const receipt = record?.slice(0, -'/record'.length);
        fixture.assertTip(survivor ?? '', local);
        fixture.assertTip(formerParent ?? '', fixture.oldParent);
        expect(captureRef(fixture, `${receipt}/survivor-metadata`)).to.equal(
          survivorMetadata
        );
        expect(
          captureRef(fixture, `${receipt}/former-parent-metadata`)
        ).to.equal(formerParentMetadata);

        const log = fixture.ok('log', 'short').output;
        expect(log).not.to.include('child (PR #2)');
        if (missing.length === 2)
          expect(log).to.include('independent-child (PR #4)');
        else expect(log).not.to.include('Pending reconciliation');
        expect(
          fixture.git(fixture.consumer, 'branch', '--list', 'child', 'parent')
        ).to.equal('');
        expect(captureRef(fixture, 'HEAD')).to.equal(checkout);
        expect(fixture.git(fixture.remote, 'show-ref')).to.equal(remote);
      } finally {
        fixture.cleanup();
      }
    });
  }

  it('retains the case if missing former-parent tracking or survivor pins cannot be verified', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      prepareSyncArchive(fixture);
      const parentRef = 'refs/branch-metadata/parent';
      const parentMetadata = captureRef(fixture, parentRef);
      const childRef = 'refs/branch-metadata/child';
      const childMetadata = captureRef(fixture, childRef);
      fixture.git(fixture.consumer, 'branch', '-D', 'child', 'parent');

      fixture.git(
        fixture.consumer,
        'update-ref',
        '-d',
        parentRef,
        parentMetadata
      );
      const parentPin = `refs/gt-metadata/sync-reconciliation/metadata/${parentMetadata}`;
      fixture.git(
        fixture.consumer,
        'update-ref',
        '-d',
        parentPin,
        parentMetadata
      );
      const beforeParentRefusal = fixture.git(fixture.consumer, 'show-ref');
      const lostParent = fixture.run([...archiveChild, '--yes']);
      expect(lostParent.status, lostParent.output).to.equal(1);
      expect(lostParent.output).to.include(
        'Missing or changed pinned evidence for child'
      );
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(
        beforeParentRefusal
      );

      fixture.git(fixture.consumer, 'update-ref', parentRef, parentMetadata);
      fixture.git(fixture.consumer, 'update-ref', parentPin, parentMetadata);
      fixture.git(
        fixture.consumer,
        'update-ref',
        '-d',
        childRef,
        childMetadata
      );
      fixture.git(
        fixture.consumer,
        'update-ref',
        '-d',
        `refs/gt-metadata/sync-reconciliation/metadata/${childMetadata}`,
        childMetadata
      );
      const beforeSurvivorRefusal = fixture.git(fixture.consumer, 'show-ref');
      const lostSurvivor = fixture.run([...archiveChild, '--yes']);
      expect(lostSurvivor.status, lostSurvivor.output).to.equal(1);
      expect(lostSurvivor.output).to.include(
        'Missing or changed pinned evidence for child'
      );
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(
        beforeSurvivorRefusal
      );
    } finally {
      fixture.cleanup();
    }
  });

  it('refuses to archive a reused branch or retire a history still used by a dependent', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      prepareSyncArchive(fixture, { dependent: true });
      fixture.git(fixture.consumer, 'branch', '-D', 'parent');
      const beforeDependentRefusal = fixture.git(fixture.consumer, 'show-ref');
      const dependent = fixture.run([...archiveChild, '--yes']);
      expect(dependent.status, dependent.output).to.equal(1);
      expect(dependent.output).to.include('dependent branches dependent');
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(
        beforeDependentRefusal
      );

      fixture.git(fixture.consumer, 'branch', '-D', 'dependent');
      fixture.git(fixture.consumer, 'branch', 'parent', 'main');
      const beforeReuseRefusal = fixture.git(fixture.consumer, 'show-ref');
      const reused = fixture.run([...archiveChild, '--yes']);
      expect(reused.status, reused.output).to.equal(1);
      expect(reused.output).to.include(
        'Original branch parent is missing or changed'
      );
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(
        beforeReuseRefusal
      );
    } finally {
      fixture.cleanup();
    }
  });

  it('refuses the old confirmation when a missing name reappears at the original tip', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const local = prepareSyncArchive(fixture);
      fixture.git(fixture.consumer, 'branch', '-D', 'child');
      const before = fixture.git(
        fixture.consumer,
        'for-each-ref',
        'refs/gt-metadata'
      );
      const result = fixture.run(archiveChild, true, [
        {
          prompt: 'Archive these two local branches?',
          input: 'y\r',
          beforeInput: ['git', 'branch', 'child', local],
        },
      ]);
      expect(result.status, result.output).to.equal(1);
      expect(result.output).to.include('Already missing: refs/heads/child');
      expect(result.output).to.include(
        'The archive plan changed after preview'
      );
      fixture.assertTip('child', local);
      fixture.assertTip('parent', fixture.oldParent);
      expect(
        fixture.git(fixture.consumer, 'for-each-ref', 'refs/gt-metadata')
      ).to.equal(before);
      expect(
        fixture.git(fixture.consumer, 'branch', '--list', 'archive/*')
      ).to.equal('');
    } finally {
      fixture.cleanup();
    }
  });

  it('refuses confirmation when pinned evidence changes for an already missing tip', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const local = prepareSyncArchive(fixture);
      fixture.git(fixture.consumer, 'branch', '-D', 'child');
      const pinned = `refs/gt-metadata/sync-reconciliation/commits/${local}`;
      const before = fixture.git(fixture.consumer, 'show-ref');
      const result = fixture.run(archiveChild, true, [
        {
          prompt: 'Archive these two local branches?',
          input: 'y\r',
          beforeInput: ['git', 'update-ref', '-d', pinned, local],
        },
      ]);
      expect(result.status, result.output).to.equal(1);
      expect(result.output).to.include(
        'Missing or changed pinned evidence for child'
      );
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(
        before
          .split('\n')
          .filter((line) => !line.endsWith(` ${pinned}`))
          .join('\n')
      );
    } finally {
      fixture.cleanup();
    }
  });
});

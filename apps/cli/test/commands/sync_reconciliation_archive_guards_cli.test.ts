import { expect } from 'chai';
import fs from 'fs-extra';
import path from 'path';
import { FrozenGetFixture } from '../lib/fixtures/frozen_get_cli';
import {
  prepareSyncArchive,
  writeArchiveTransactionShim,
} from '../lib/fixtures/sync_archive_cli';

const archiveArgs = ['sync', '--archive-reconciliation', 'child'];

describe('sync CLI archive guards', function () {
  this.timeout(120000);
  let fixture: FrozenGetFixture;

  beforeEach(() => {
    fixture = new FrozenGetFixture(false);
  });

  afterEach(() => fixture.cleanup());

  it('refuses a branch that occupies the archive namespace during preview', () => {
    prepareSyncArchive(fixture);
    fixture.git(fixture.consumer, 'branch', 'archive', 'main');
    const before = fixture.git(fixture.consumer, 'show-ref');

    const result = fixture.run([...archiveArgs, '--dry-run']);
    expect(result.status).to.equal(1);
    expect(result.output).to.include('refs/heads/archive');
    expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(before);
  });

  it('refuses changed former-parent tracking even if its tip and PR still match', () => {
    prepareSyncArchive(fixture);
    const ref = 'refs/branch-metadata/parent';
    const original = JSON.parse(
      fixture.git(fixture.consumer, 'cat-file', 'blob', ref)
    );
    const file = path.join(fixture.root, 'changed-tracking.json');
    fs.writeJsonSync(file, {
      ...original,
      parentBranchRevision: fixture.oldParent,
    });
    const updated = fixture.git(fixture.consumer, 'hash-object', '-w', file);
    fixture.git(fixture.consumer, 'update-ref', ref, updated);
    const before = fixture.git(fixture.consumer, 'show-ref');

    const result = fixture.run([...archiveArgs, '--yes']);
    expect(result.status).to.equal(1);
    expect(result.output).to.include('tracking data for parent');
    expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(before);
  });

  it('archives compatible legacy tracking with its original tips intact', () => {
    const local = prepareSyncArchive(fixture);
    const ref = 'refs/gt-metadata/sync-reconciliation/state';
    const value = JSON.parse(
      fixture.git(fixture.consumer, 'cat-file', 'blob', ref)
    );
    const [entry] = value.entries;
    const formerParentMetadata = entry.formerParentMetadata;
    expect(formerParentMetadata).to.be.a('string');
    delete entry.formerParentMetadata;
    const legacy = path.join(fixture.root, 'legacy-entry.json');
    fs.writeJsonSync(legacy, value);
    const oid = fixture.git(fixture.consumer, 'hash-object', '-w', legacy);
    fixture.git(fixture.consumer, 'update-ref', ref, oid);
    fixture.git(
      fixture.consumer,
      'update-ref',
      '-d',
      `refs/gt-metadata/sync-reconciliation/metadata/${formerParentMetadata}`,
      formerParentMetadata
    );

    const result = fixture.ok(...archiveArgs, '--yes');
    const archive = result.output.match(
      /archive\/reconciliation\/[^\s]+\/survivor/u
    )?.[0];
    fixture.assertTip(archive ?? '', local);
    fixture.assertTip(
      (archive ?? '').replace(/survivor$/, 'former-parent'),
      fixture.oldParent
    );
  });

  it('preserves a live descendant tracked through a missing intermediate branch', () => {
    prepareSyncArchive(fixture);
    addTrackedGrandchild(fixture);
    fixture.git(fixture.consumer, 'branch', '-D', 'dependent');
    const before = fixture.git(fixture.consumer, 'show-ref');

    const result = fixture.run([...archiveArgs, '--yes']);
    expect(result.status).to.equal(1);
    expect(result.output).to.include('dependent branches grandchild');
    expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(before);
  });

  it('refuses retirement if a linked worktree checks out the survivor during archive preparation', () => {
    const local = prepareSyncArchive(fixture);
    const worktree = path.join(fixture.root, 'linked');
    fixture.git(
      fixture.consumer,
      'worktree',
      'add',
      '--detach',
      worktree,
      'main'
    );
    fixture.commandTimeoutMs = 60_000;
    const git = path.join(fixture.bin, 'git');
    writeGitShim(
      git,
      `if (args.includes('hash-object') && args.includes('-w')) {
  const result = child.spawnSync('/usr/bin/git', ['-C', ${JSON.stringify(
    worktree
  )}, 'switch', 'child'], {stdio:'ignore'});
  if (result.status !== 0) process.exit(1);
}`
    );

    const result = fixture.run([...archiveArgs, '--yes']);
    expect(result.status).to.equal(1);
    expect(result.output).to.include('checked out in worktree');
    fixture.assertTip('child', local);
    fixture.assertTip('parent', fixture.oldParent);
    expect(fixture.git(worktree, 'branch', '--show-current')).to.equal('child');
    expect(fixture.git(worktree, 'status', '--porcelain')).to.equal('');
  });
});

describe('sync CLI archive worktree registration', function () {
  this.timeout(120000);

  it('keeps the original refs if a linked worktree is created just before retirement prepares', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const local = prepareSyncArchive(fixture);
      fixture.commandTimeoutMs = 60_000;
      const linked = path.join(fixture.root, 'new-linked');
      const shim = path.join(fixture.bin, 'git');
      writeArchiveTransactionShim(shim, {
        beforePrepare: `if (input.includes('delete refs/heads/child\\0')) {
  const result = child.spawnSync('/usr/bin/git', ['worktree', 'add', ${JSON.stringify(
    linked
  )}, 'child']);
  if (result.status !== 0) process.exit(1);
}`,
      });

      const result = fixture.run([...archiveArgs, '--yes']);
      fs.removeSync(shim);
      expect(result.status, result.output).to.equal(1);
      expect(result.output, result.output).to.include(
        'Linked worktrees changed'
      );
      fixture.assertTip('child', local);
      fixture.assertTip('parent', fixture.oldParent);
      expect(fixture.git(linked, 'rev-parse', 'HEAD')).to.equal(local);
      expect(fixture.git(linked, 'status', '--porcelain')).to.equal('');
    } finally {
      fixture.cleanup();
    }
  });

  it('lets Git refuse a new worktree checkout while the source deletion is prepared', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const local = prepareSyncArchive(fixture);
      fixture.commandTimeoutMs = 60_000;
      const linked = path.join(fixture.root, 'new-linked');
      const marker = path.join(fixture.root, 'native-branch-lock');
      const shim = path.join(fixture.bin, 'git');
      writeArchiveTransactionShim(shim, {
        afterPrepare: `if (input.includes('delete refs/heads/child\\0')) {
  const result = child.spawnSync('/usr/bin/git', ['worktree', 'add', ${JSON.stringify(
    linked
  )}, 'child'], {encoding: 'utf8'});
  if (result.status === 0 || !result.stderr.includes('refs/heads/child.lock')) {
    process.stderr.write(result.stderr);
    process.exit(1);
  }
  fs.writeFileSync(${JSON.stringify(marker)}, result.stderr);
}`,
      });

      const result = fixture.run([...archiveArgs, '--yes']);
      fs.removeSync(shim);
      expect(fs.readFileSync(marker, 'utf8')).to.include(
        'refs/heads/child.lock'
      );
      expect(fs.existsSync(linked)).to.equal(false);
      expect(result.status, result.output).to.equal(0);
      const archived = result.output.match(
        /archive\/reconciliation\/[^\s]+\/survivor/u
      )?.[0];
      fixture.assertTip(archived ?? '', local);
    } finally {
      fixture.cleanup();
    }
  });
});

describe('sync CLI archive late worktree registration', function () {
  this.timeout(120000);

  it('restores exact original refs when a worktree registers without checkout during commit', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const local = prepareSyncArchive(fixture);
      fixture.commandTimeoutMs = 60_000;
      const linked = path.join(fixture.root, 'new-linked');
      const shim = path.join(fixture.bin, 'git');
      const originalRefs = ['child', 'parent'].map(
        (branch) =>
          [
            branch,
            fixture.git(
              fixture.consumer,
              'rev-parse',
              'refs/branch-metadata/' + branch
            ),
          ] as const
      );
      writeArchiveTransactionShim(shim, {
        beforeCommit: `if (input.includes('delete refs/heads/child\\0')) {
  const result = child.spawnSync('/usr/bin/git', ['worktree', 'add', '--no-checkout', ${JSON.stringify(
    linked
  )}, 'child'], {encoding: 'utf8'});
  if (result.status !== 0) {
    process.stderr.write(result.stderr);
    process.exit(1);
  }
}`,
      });

      const result = fixture.run([...archiveArgs, '--yes']);
      fs.removeSync(shim);
      expect(result.status, result.output).to.equal(1);
      expect(result.output, result.output).to.include(
        'Linked worktrees changed'
      );
      fixture.assertTip('child', local);
      fixture.assertTip('parent', fixture.oldParent);
      for (const [branch, oid] of originalRefs) {
        expect(
          fixture.git(
            fixture.consumer,
            'rev-parse',
            'refs/branch-metadata/' + branch
          )
        ).to.equal(oid);
      }
      expect(fixture.git(linked, 'rev-parse', 'HEAD')).to.equal(local);
      expect(fixture.ok('log', 'short').output).to.include(
        'Pending reconciliation'
      );
    } finally {
      fixture.cleanup();
    }
  });
});

describe('sync CLI interrupted archive retirement', function () {
  this.timeout(120000);
  let fixture: FrozenGetFixture;

  beforeEach(() => {
    fixture = new FrozenGetFixture(false);
  });

  afterEach(() => fixture.cleanup());

  it('guards a detached linked HEAD during the original ref update', () => {
    const local = prepareSyncArchive(fixture);
    const worktree = path.join(fixture.root, 'linked');
    fixture.git(
      fixture.consumer,
      'worktree',
      'add',
      '--detach',
      worktree,
      'main'
    );
    const before = fixture.git(worktree, 'rev-parse', 'HEAD');
    const marker = path.join(fixture.root, 'switch-refused');
    fixture.commandTimeoutMs = 60_000;
    const shim = path.join(fixture.bin, 'git');
    writeArchiveTransactionShim(shim, {
      afterPrepare: `if (input.includes('delete refs/heads/child\\0')) {
  const result = child.spawnSync('/usr/bin/git', ['-C', ${JSON.stringify(
    worktree
  )}, 'switch', 'child'], {encoding:'utf8'});
  if (result.status === 0 || !result.stderr.includes('HEAD.lock')) process.exit(1);
  fs.writeFileSync(${JSON.stringify(marker)}, 'observed');
}`,
    });
    const result = fixture.ok(...archiveArgs, '--yes');
    fs.removeSync(shim);
    expect(fs.readFileSync(marker, 'utf8')).to.equal('observed');
    expect(fixture.git(worktree, 'rev-parse', 'HEAD')).to.equal(before);
    expect(fixture.git(worktree, 'branch', '--show-current')).to.equal('');
    const archived = result.output.match(
      /archive\/reconciliation\/[^\s]+\/survivor/u
    )?.[0];
    fixture.assertTip(archived ?? '', local);
  });

  it('retains a complete archive before partial retirement and retries only with fresh consent', () => {
    const local = prepareSyncArchive(fixture);
    fixture.commandTimeoutMs = 60_000;
    const parentMetadata = fixture.git(
      fixture.consumer,
      'rev-parse',
      'refs/branch-metadata/parent'
    );
    const git = path.join(fixture.bin, 'git');
    const marker = path.join(fixture.root, 'partial-retirement');
    writeArchiveTransactionShim(git, {
      beforePrepare: `if (input.includes('delete refs/heads/child\\0')) {
  const retire = (ref, oid) => child.spawnSync('/usr/bin/git', ['update-ref', '-d', ref, oid]).status;
  if (retire('refs/heads/child', ${JSON.stringify(local)}) !== 0 ||
      retire('refs/branch-metadata/parent', ${JSON.stringify(
        parentMetadata
      )}) !== 0) process.exit(1);
  fs.writeFileSync(${JSON.stringify(marker)}, 'observed');
  process.kill(process.ppid, 'SIGKILL');
  process.exit(1);
}`,
    });
    expect(fixture.run([...archiveArgs, '--yes']).status).to.equal(null);
    fs.removeSync(git);
    expect(fs.readFileSync(marker, 'utf8')).to.equal('observed');

    const archived = fixture
      .git(
        fixture.consumer,
        'branch',
        '--list',
        'archive/reconciliation/*/survivor',
        '--format=%(refname:short)'
      )
      .trim();
    expect(archived).to.match(/^archive\/reconciliation\/.+\/survivor$/u);
    fixture.assertTip(archived, local);
    fixture.assertTip('parent', fixture.oldParent);
    const before = fixture.git(fixture.consumer, 'show-ref');
    expect(fixture.run(archiveArgs).status).to.equal(1);
    expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(before);

    expect(fixture.ok(...archiveArgs, '--yes').output).to.include(
      'Archived reconciliation for child'
    );
    fixture.assertTip(archived, local);
    expect(
      fixture.git(fixture.consumer, 'branch', '--list', 'child', 'parent')
    ).to.equal('');
    expect(fixture.ok(...archiveArgs, '--dry-run').output).to.include(
      'Already archived reconciliation for child'
    );
  });
});

function writeGitShim(file: string, script: string): void {
  fs.writeFileSync(
    file,
    `#!${process.execPath}
const child = require('child_process');
const args = process.argv.slice(2);
${script}
process.exit(child.spawnSync('/usr/bin/git', args, {stdio:'inherit'}).status ?? 1);
`,
    { mode: 0o755 }
  );
}

function addTrackedGrandchild(fixture: FrozenGetFixture): void {
  const ref = 'refs/branch-metadata/child';
  const original = fixture.git(fixture.consumer, 'rev-parse', ref);
  const pin = 'refs/gt-metadata/sync-reconciliation/state';
  const state = fixture.git(fixture.consumer, 'rev-parse', pin);
  fixture.git(fixture.consumer, 'update-ref', '-d', pin, state);
  try {
    fixture.ok('create', 'dependent', '--onto', 'child');
    fixture.ok('create', 'grandchild');
    fixture.ok('checkout', 'main');
  } finally {
    fixture.git(fixture.consumer, 'update-ref', ref, original);
    fixture.git(fixture.consumer, 'update-ref', pin, state);
  }
}

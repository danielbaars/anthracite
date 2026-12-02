import { expect } from 'chai';
import fs from 'fs-extra';
import path from 'path';
import { FrozenGetFixture } from '../lib/fixtures/frozen_get_cli';
import { prepareSyncArchive } from '../lib/fixtures/sync_archive_cli';

const archiveArgs = ['sync', '--archive-reconciliation', 'child'];

describe('sync CLI reconciliation archive retry', function () {
  this.timeout(120000);

  it('finds the complete archive after interruption following the ref transaction', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const local = prepareSyncArchive(fixture);
      const remote = fixture.git(fixture.remote, 'show-ref');
      const calls = fs.readFileSync(fixture.ghCalls, 'utf8');
      interruptArchive(fixture, 'after');
      expect(
        fixture.git(fixture.consumer, 'branch', '--list', 'child', 'parent')
      ).to.equal('');
      const refs = fixture.git(fixture.consumer, 'show-ref');
      const lock = path.join(fixture.consumer, '.git/.graphite_cache_lock');
      const interruptedLock = fs.readFileSync(lock, 'utf8');

      const preview = fixture.ok(...archiveArgs, '--dry-run');
      expect(preview.output).to.include(
        'Already archived reconciliation for child'
      );
      expect(fs.readFileSync(lock, 'utf8')).to.equal(interruptedLock);
      const retry = fixture.ok(...archiveArgs, '--yes');
      expect(retry.output).to.include(
        'Already archived reconciliation for child'
      );
      const archived = retry.output.match(
        /archive\/reconciliation\/[^\s]+\/survivor/u
      )?.[0];
      expect(archived).to.be.a('string');
      fixture.assertTip(archived ?? '', local);
      expect(fs.existsSync(lock)).to.equal(false);
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(refs);
      expect(fixture.git(fixture.remote, 'show-ref')).to.equal(remote);
      expect(fs.readFileSync(fixture.ghCalls, 'utf8')).to.equal(calls);
    } finally {
      fixture.cleanup();
    }
  });

  it('only resumes an interrupted pending archive after fresh explicit consent', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const local = prepareSyncArchive(fixture);
      const refs = fixture.git(fixture.consumer, 'show-ref');
      const before = fixture.observe();
      interruptArchive(fixture, 'before');
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(refs);
      expect(fixture.observe()).to.deep.equal(before);
      const lock = path.join(fixture.consumer, '.git/.graphite_cache_lock');
      const interruptedLock = fs.readFileSync(lock, 'utf8');

      const preview = fixture.ok(...archiveArgs, '--dry-run');
      expect(preview.output).to.include('Archive reconciliation for child');
      const unconfirmed = fixture.run(archiveArgs);
      expect(unconfirmed.status).to.equal(1);
      expect(unconfirmed.output).to.include('Specify --yes');
      expect(fs.readFileSync(lock, 'utf8')).to.equal(interruptedLock);
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(refs);

      const originalLock = path.join(fixture.root, 'owned-lock');
      fs.renameSync(lock, originalLock);
      fs.writeFileSync(lock, interruptedLock);
      const foreign = fixture.run([...archiveArgs, '--yes']);
      expect(foreign.status).to.equal(1);
      expect(foreign.output).to.include(
        'Another operation holds the cache lock'
      );
      expect(fs.readFileSync(lock, 'utf8')).to.equal(interruptedLock);
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(refs);
      fs.renameSync(originalLock, lock);

      const retry = fixture.ok(...archiveArgs, '--yes');
      expect(retry.output).to.include('Archived reconciliation for child');
      const archived = retry.output.match(
        /archive\/reconciliation\/[^\s]+\/survivor/u
      )?.[0];
      fixture.assertTip(archived ?? '', local);
      expect(fs.existsSync(lock)).to.equal(false);
      const archivedRefs = fixture.git(fixture.consumer, 'show-ref');
      expect(fixture.ok(...archiveArgs, '--yes').output).to.include(
        'Already archived reconciliation for child'
      );
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(archivedRefs);
    } finally {
      fixture.cleanup();
    }
  });
});

describe('sync CLI completed archive evidence', function () {
  this.timeout(120000);

  it('refuses changed archive tips and a reused original branch name', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const local = prepareSyncArchive(fixture);
      const archived = fixture
        .ok(...archiveArgs, '--yes')
        .output.match(/archive\/reconciliation\/[^\s]+\/survivor/u)?.[0];
      expect(archived).to.be.a('string');
      const archivedRef = `refs/heads/${archived}`;
      const main = fixture.git(fixture.consumer, 'rev-parse', 'main');
      fixture.git(fixture.consumer, 'update-ref', archivedRef, main, local);
      const changed = fixture.git(fixture.consumer, 'show-ref');
      const refused = fixture.run([...archiveArgs, '--yes']);
      expect(refused.status).to.equal(1);
      expect(refused.output).to.include('is missing or changed');
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(changed);

      fixture.git(fixture.consumer, 'update-ref', archivedRef, local, main);
      fixture.git(fixture.consumer, 'branch', 'child', local);
      const reused = fixture.git(fixture.consumer, 'show-ref');
      const ambiguous = fixture.run([...archiveArgs, '--yes']);
      expect(ambiguous.status).to.equal(1);
      expect(ambiguous.output).to.include(
        'Original branch name child is in use again'
      );
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(reused);
    } finally {
      fixture.cleanup();
    }
  });

  it('refuses competing archive receipts without repeating ref updates', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      prepareSyncArchive(fixture);
      const receipt = fixture
        .ok(...archiveArgs, '--yes')
        .output.match(
          /refs\/gt-metadata\/sync-reconciliation-archive\/[^\s]+\/record/u
        )?.[0];
      expect(receipt).to.be.a('string');
      const root = path.posix.dirname(path.posix.dirname(receipt ?? ''));
      fixture.git(
        fixture.consumer,
        'update-ref',
        `${root}/conflicting/record`,
        receipt ?? ''
      );
      const refs = fixture.git(fixture.consumer, 'show-ref');
      const retry = fixture.run([...archiveArgs, '--yes']);
      expect(retry.status).to.equal(1);
      expect(retry.output).to.include('missing or ambiguous');
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(refs);
    } finally {
      fixture.cleanup();
    }
  });
});

function interruptArchive(
  fixture: FrozenGetFixture,
  when: 'before' | 'after'
): void {
  fixture.commandTimeoutMs = 60_000;
  const git = path.join(fixture.bin, 'git');
  const marker = path.join(fixture.root, 'interrupted');
  fs.writeFileSync(
    git,
    `#!${process.execPath}
const args = process.argv.slice(2);
const run = () => require('child_process').spawnSync('/usr/bin/git', args, { stdio: 'inherit' });
if (args.includes('update-ref') && args.includes('--stdin') && args.includes('--no-deref') && !args.includes('--git-dir')) {
  const input = require('fs').readFileSync(0);
  const localRun = () => require('child_process').spawnSync('/usr/bin/git', args, { input, stdio: ['pipe', 'inherit', 'inherit'] });
  const after = ${JSON.stringify(when)} === 'after';
  if (!after || input.includes(Buffer.from('delete refs/gt-metadata/sync-reconciliation/state\\0'))) {
    if (after && localRun().status !== 0) process.exit(1);
    require('fs').writeFileSync(${JSON.stringify(marker)}, 'observed');
    process.kill(process.ppid, 'SIGKILL');
    process.exit(1);
  }
  process.exit(localRun().status ?? 1);
}
process.exit(run().status ?? 1);
`,
    { mode: 0o755 }
  );
  try {
    expect(fixture.run([...archiveArgs, '--yes']).status).to.equal(null);
    expect(fs.readFileSync(marker, 'utf8')).to.equal('observed');
  } finally {
    fs.removeSync(git);
  }
}

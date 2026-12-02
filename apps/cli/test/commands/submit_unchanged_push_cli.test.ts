import fs from 'fs';
import path from 'path';
import { expect } from 'chai';
import { SubmitCliFixture } from '../lib/fixtures/submit_cli';
import { runCliInPty } from '../lib/utils/run_cli_in_pty';
import { getTestCliCommand } from '../../src/lib/utils/test_cli_command';

describe('submit with already published branches', function () {
  this.timeout(120000);
  let fixture: SubmitCliFixture;

  beforeEach(() => {
    fixture = new SubmitCliFixture(60000);
  });
  afterEach(() => fixture.cleanup());

  it('uses current GitHub PR information in preview without writing local refs', () => {
    seedPublishedStack(fixture, ['feature']);
    fixture.succeed('submit', '--title', 'Cached title');
    fixture.setPrs(
      fixture.prs().map((pr) => ({
        ...pr,
        title: 'Current title',
        body: 'Current description',
      }))
    );
    const localRefs = fixture.git('show-ref');
    const remoteHeads = fixture.git('ls-remote', '--heads', 'origin');
    const prs = fixture.prs();
    const pushes = recordPushHooks(fixture);
    fixture.clearCalls();

    const output = fixture.succeed(
      'submit',
      '--title',
      'Current title',
      '--dry-run'
    );

    expect(output).to.include('feature (No-op)');
    expect(output).to.include('Dependency footers to repair: feature (#1)');
    expect(fixture.git('show-ref')).to.equal(localRefs);
    expect(fixture.git('ls-remote', '--heads', 'origin')).to.equal(remoteHeads);
    expect(fixture.prs()).to.deep.equal(prs);
    expect(pushes()).to.deep.equal([]);
    expect(
      fixture
        .calls()
        .filter((call) => ['edit', 'ready', 'create'].includes(call[1]))
    ).to.deep.equal([]);
  });

  it('only pushes the new branch while adding requested assignees to published ancestors', () => {
    const ancestors = ['base', 'first', 'second', 'third'];
    seedPublishedStack(fixture, ancestors);
    fixture.git('config', 'branch.base.merge', 'refs/heads/main');
    const parent = ancestors[ancestors.length - 1];
    fixture.branch('target', parent);
    const head = fixture.git('rev-parse', 'target');
    const pushes = recordPushHooks(fixture);
    const before = fixture.prs();
    const localHeads = fixture.git('show-ref');
    const remoteHeads = fixture.git('ls-remote', '--heads', 'origin');
    const args = [
      'submit',
      '--branch',
      'target',
      '--assignees',
      '@me',
      '--publish',
    ];

    const preview = fixture.succeed(...args, '--dry-run');
    expect(pushes()).to.deep.equal([]);
    expect(fixture.git('show-ref')).to.equal(localHeads);
    expect(fixture.git('ls-remote', '--heads', 'origin')).to.equal(remoteHeads);
    expect(fixture.prs()).to.deep.equal(before);

    fixture.succeed(...args);
    expect(pushes()).to.deep.equal(['refs/heads/target']);
    expect(preview).to.include('Push: target');
    expect(preview).to.include(
      'PR only (already published): base, first, second, third'
    );
    expect(fixture.remoteSha('target')).to.equal(head);
    expect(fixture.git('config', '--get', 'branch.target.merge')).to.equal(
      'refs/heads/target'
    );
    expect(fixture.git('config', '--get', 'branch.base.merge')).to.equal(
      'refs/heads/main'
    );
    expect(
      fixture
        .prs()
        .map((pr) => [pr.headRefName, pr.assignees?.map(({ login }) => login)])
    ).to.deep.equal(
      [...ancestors, 'target'].map((name) => [name, ['fixture-user']])
    );
  });
});

// Independent public CLI scenarios share only fixture setup.
// eslint-disable-next-line max-lines-per-function
describe('submit push destination verification', function () {
  this.timeout(120000);
  let fixture: SubmitCliFixture;

  beforeEach(() => {
    fixture = new SubmitCliFixture();
    seedPublishedStack(fixture, ['feature']);
  });
  afterEach(() => fixture.cleanup());

  it('uses the mapped branch ref at every push URL', () => {
    const mirror = path.join(fixture.root, 'mirror.git');
    const tip = fixture.remoteSha('feature');
    fixture.git(
      '--git-dir',
      fixture.remote,
      'update-ref',
      'refs/heads/mapped',
      tip
    );
    fixture.git('clone', '--bare', fixture.remote, mirror);
    fixture.git('config', '--add', 'remote.origin.pushurl', fixture.remote);
    fixture.git('config', '--add', 'remote.origin.pushurl', mirror);
    fixture.git(
      'config',
      'remote.origin.push',
      'refs/heads/feature:refs/heads/mapped'
    );
    const pushes = recordPushHooks(fixture);

    const output = fixture.succeed('submit', '--title', 'First title');
    expect(output).to.include('PR only (already published): feature');
    expect(pushes()).to.deep.equal([]);
    expect(fixture.prs()[0].title).to.equal('First title');

    fixture.git('--git-dir', mirror, 'update-ref', '-d', 'refs/heads/mapped');
    const plan = fixture.succeed(
      'submit',
      '--title',
      'Second title',
      '--dry-run'
    );
    expect(plan).to.include('Push: feature');
    const refused = fixture.cli('submit', '--title', 'Second title');
    expect(refused.status, refused.stdout + refused.stderr).to.equal(1);
    expect(refused.stderr).to.include(
      'Force-with-lease push of feature failed'
    );
    expect(fixture.prs()[0].title).to.equal('First title');
    const beforeForce = pushes().length;

    fixture.succeed('submit', '--title', 'Second title', '--force');
    expect(pushes().slice(beforeForce)).to.deep.equal([
      '<empty>',
      'refs/heads/feature',
    ]);
    expect(
      fixture.git('--git-dir', mirror, 'rev-parse', 'refs/heads/mapped')
    ).to.equal(tip);
    expect(fixture.prs()[0].title).to.equal('Second title');
  });

  it('refuses a role write when the push ref disappears during its GitHub read', () => {
    const mirror = path.join(fixture.root, 'mirror.git');
    fixture.git('clone', '--bare', fixture.remote, mirror);
    fixture.git('config', 'remote.origin.pushurl', mirror);
    const pushes = recordPushHooks(fixture);
    const originalPrs = fixture.prs();
    removeMirrorRefDuringAssigneeRead(fixture, mirror);

    const result = fixture.cli('submit', '--assignees', 'somebody');
    expect(result.status, result.stdout + result.stderr).to.equal(1);
    expect(result.stderr).to.include(
      'Cannot verify the already published head of feature'
    );
    expect(pushes()).to.deep.equal([]);
    expect(fixture.prs()).to.deep.equal(originalPrs);
    expect(
      fixture.calls().filter((call) => call.includes('--add-assignee'))
    ).to.deep.equal([]);
    expect(fixture.git('ls-remote', mirror, 'refs/heads/feature')).to.equal('');
  });

  for (const change of ['changed', 'deleted', 'unavailable', 'rerouted']) {
    it(`refuses an already published branch when the planned destination is ${change}`, () => {
      const pushes = recordPushHooks(fixture);
      const originalPrs = fixture.prs();
      const tip = fixture.remoteSha('feature');
      const main = fixture.remoteSha('main');
      fixture.clearCalls();
      const changeCommand = changePushDestination(fixture, change, main);

      const result = runCliInPty(
        getTestCliCommand([
          'submit',
          '--interactive',
          '--no-edit',
          '--confirm',
          '--title',
          'Changed metadata',
        ]),
        {
          cwd: fixture.repo,
          env: fixture.env,
          responses: [
            {
              prompt: 'Continue with this submit operation?',
              input: 'y\r',
              beforeInput: changeCommand,
            },
          ],
        }
      );
      expect(result.status, result.output).to.equal(1);
      expect(result.output).to.include('PR only (already published): feature');
      expect(result.output).to.include(
        'Cannot verify the already published head of feature'
      );
      expect(pushes()).to.deep.equal([]);
      expect(fixture.prs()).to.deep.equal(originalPrs);
      expect(
        fixture
          .calls()
          .filter((call) => ['edit', 'ready', 'create'].includes(call[1]))
      ).to.deep.equal([]);
      expect(fixture.remoteSha('feature')).to.equal(
        change === 'changed' ? main : change === 'deleted' ? '' : tip
      );
    });
  }
});

function seedPublishedStack(
  fixture: SubmitCliFixture,
  branches: string[]
): void {
  let parent = 'main';
  for (const branch of branches) {
    fixture.branch(branch, parent);
    parent = branch;
  }
  fixture.git('push', '-u', 'origin', ...branches);
  fixture.setPrs(
    branches.map((name, index) => ({
      number: index + 1,
      url: `https://github.com/fixture/submit/pull/${index + 1}`,
      headRefName: name,
      headRefOid: fixture.remoteSha(name),
      baseRefName: branches[index - 1] ?? 'main',
      title: name,
      body: `Original description for ${name}`,
      state: 'OPEN',
      isDraft: false,
      reviewDecision: 'REVIEW_REQUIRED',
      reviewRequests: [],
      assignees: name === 'second' ? [] : [{ login: 'fixture-user' }],
    }))
  );
}

function changePushDestination(
  fixture: SubmitCliFixture,
  change: string,
  main: string
): string[] {
  const update = ['git', '--git-dir', fixture.remote, 'update-ref'];
  if (change === 'changed') return [...update, 'refs/heads/feature', main];
  if (change === 'deleted') return [...update, '-d', 'refs/heads/feature'];
  const mirror = path.join(fixture.root, 'mirror.git');
  fixture.git('clone', '--bare', fixture.remote, mirror);
  if (change === 'unavailable') {
    fixture.git('config', 'remote.origin.pushurl', mirror);
    return ['mv', mirror, mirror + '.moved'];
  }
  return ['git', 'config', 'remote.origin.pushurl', mirror];
}

function removeMirrorRefDuringAssigneeRead(
  fixture: SubmitCliFixture,
  mirror: string
): void {
  const shim = path.join(fixture.root, 'bin', 'gh');
  const original = shim + '-original';
  fs.renameSync(shim, original);
  fs.writeFileSync(
    shim,
    `#!${process.execPath}
const cp = require('node:child_process');
const args = process.argv.slice(2);
const result = cp.spawnSync(${JSON.stringify(
      original
    )}, args, { encoding: 'utf8' });
if (result.status === 0 && args[0] === 'pr' && args[1] === 'view' &&
    args.includes('headRefName,number,assignees,state')) {
  cp.execFileSync('git', ['--git-dir', ${JSON.stringify(
    mirror
  )}, 'update-ref', '-d', 'refs/heads/feature']);
}
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.status ?? 1;
`,
    { mode: 0o755 }
  );
}

function recordPushHooks(fixture: SubmitCliFixture): () => string[] {
  const marker = path.join(fixture.root, 'pre-push.log');
  const hooks = path.join(fixture.root, 'push-hooks');
  fs.mkdirSync(hooks);
  fixture.git('config', 'core.hooksPath', hooks);
  fixture.env.ANTHRACITE_TEST_PUSH_LOG = marker;
  fs.writeFileSync(
    path.join(hooks, 'pre-push'),
    [
      '#!/bin/sh',
      'input=$(cat)',
      'if [ -z "$input" ]; then input="<empty>"; fi',
      'printf "%s\\n" "$input" >> "$ANTHRACITE_TEST_PUSH_LOG"',
      '',
    ].join('\n'),
    { mode: 0o755 }
  );
  return () =>
    fs.existsSync(marker)
      ? fs
          .readFileSync(marker, 'utf8')
          .trim()
          .split('\n')
          .map((line) => line.split(' ')[0])
      : [];
}

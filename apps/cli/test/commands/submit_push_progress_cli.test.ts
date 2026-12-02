import fs from 'fs';
import path from 'path';
import { expect } from 'chai';
import { SubmitCliFixture } from '../lib/fixtures/submit_cli';

describe('submit push progress through the public CLI', function () {
  this.timeout(120000);
  let fixture: SubmitCliFixture;

  beforeEach(() => {
    fixture = new SubmitCliFixture(60000);
  });
  afterEach(() => fixture.cleanup());

  it('discloses an explicit --always attempt and still runs the hook', () => {
    fixture.branch('feature', 'main');
    fixture.succeed('submit');
    const before = fixture.prs();
    const heads = fixture.git('ls-remote', '--heads', 'origin');
    const pushes = recordPushHooks(fixture);

    const preview = fixture.succeed('submit', '--always', '--dry-run');
    expect(preview).to.include('Push (--always): feature');
    expect(pushes()).to.deep.equal([]);
    expect(fixture.prs()).to.deep.equal(before);
    expect(fixture.git('ls-remote', '--heads', 'origin')).to.equal(heads);

    fixture.succeed('submit', '--always');
    expect(pushes()).to.deep.equal(['<empty>']);
    expect(fixture.prs()).to.deep.equal(before);
    expect(fixture.git('ls-remote', '--heads', 'origin')).to.equal(heads);

    const body = path.join(fixture.root, 'description.md');
    fs.writeFileSync(body, 'Changed description');
    fixture.env.ANTHRACITE_TEST_GH_BODY_FAILURE_HEAD = 'feature';
    const failed = fixture.cli('submit', '--always', '--body-file', body);
    expect(failed.status, failed.stdout + failed.stderr).to.equal(1);
    expect(failed.stderr)
      .to.include('Git push completed for feature.')
      .and.not.include('Code for feature was already pushed');
    expect(pushes()).to.deep.equal(['<empty>', '<empty>']);
    expect(fixture.prs()).to.deep.equal(before);
    expect(fixture.git('ls-remote', '--heads', 'origin')).to.equal(heads);
  });

  it('distinguishes confirmed pushes and already published heads after a hook refusal', () => {
    fixture.branch('base', 'main');
    fixture.succeed('submit');
    fixture.branch('first', 'base');
    fixture.branch('blocked', 'first');
    fixture.branch('later', 'blocked');
    const pushes = recordPushHooks(fixture);
    fixture.env.ANTHRACITE_TEST_REJECT_PUSH = 'refs/heads/blocked';
    const args = ['submit', '--assignees', '@me'];

    const failed = fixture.cli(...args);
    expect(failed.status, failed.stdout + failed.stderr).to.equal(1);
    expect(failed.stderr)
      .to.include('Submission stopped at blocked.')
      .and.include('Completed Git pushes: first')
      .and.include('Already published (push skipped): base')
      .and.include('Not attempted: PR and role changes for blocked')
      .and.include(
        'Not attempted: submission of later; dependency footer updates.'
      );
    expect(pushes()).to.deep.equal(['refs/heads/first', 'refs/heads/blocked']);
    expect(fixture.remoteSha('base')).to.equal(
      fixture.git('rev-parse', 'base')
    );
    expect(fixture.remoteSha('first')).to.equal(
      fixture.git('rev-parse', 'first')
    );
    expect(fixture.remoteSha('blocked')).to.equal('');
    expect(fixture.remoteSha('later')).to.equal('');
    expect(
      fixture.prs().map((pr) => [pr.headRefName, pr.assignees])
    ).to.deep.equal(
      ['base', 'first'].map((name) => [name, [{ login: 'fixture-user' }]])
    );
    const confirmedNumbers = fixture.prs().map((pr) => pr.number);

    delete fixture.env.ANTHRACITE_TEST_REJECT_PUSH;
    fixture.succeed(...args);
    expect(pushes()).to.deep.equal([
      'refs/heads/first',
      'refs/heads/blocked',
      'refs/heads/blocked',
      'refs/heads/later',
    ]);
    expect(
      fixture
        .prs()
        .slice(0, 2)
        .map((pr) => pr.number)
    ).to.deep.equal(confirmedNumbers);
    expect(
      fixture.prs().map((pr) => [pr.headRefName, pr.assignees])
    ).to.deep.equal(
      ['base', 'first', 'blocked', 'later'].map((name) => [
        name,
        [{ login: 'fixture-user' }],
      ])
    );
    expect(fixture.remoteSha('blocked')).to.equal(
      fixture.git('rev-parse', 'blocked')
    );
    expect(fixture.remoteSha('later')).to.equal(
      fixture.git('rev-parse', 'later')
    );
  });
});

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
      'ref=${input%% *}',
      'printf "%s\\n" "${ref:-<empty>}" >> "$ANTHRACITE_TEST_PUSH_LOG"',
      'if [ "${ANTHRACITE_TEST_REJECT_PUSH:-}" = "${ref:-<empty>}" ]; then exit 1; fi',
      '',
    ].join('\n'),
    { mode: 0o755 }
  );
  return () =>
    fs.existsSync(marker)
      ? fs.readFileSync(marker, 'utf8').trim().split('\n')
      : [];
}

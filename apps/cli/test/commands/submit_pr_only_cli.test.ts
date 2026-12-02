import { expect } from 'chai';
import fs from 'fs';
import path from 'path';
import { SubmitCliFixture } from '../lib/fixtures/submit_cli';

// Independent public CLI scenarios share only fixture setup.
// eslint-disable-next-line max-lines-per-function
describe('submit PR-only operations', function () {
  this.timeout(120000);
  let fixture: SubmitCliFixture;

  beforeEach(() => {
    fixture = new SubmitCliFixture(60000);
  });
  afterEach(() => fixture.cleanup());

  it('creates a PR with explicit details and roles for an already published branch', () => {
    fixture.branch('feature', 'main');
    fixture.git('push', 'origin', 'feature');
    const head = fixture.git('rev-parse', 'feature');
    const remoteHeads = fixture.git('ls-remote', '--heads', 'origin');
    const body = 'Published description\n\nSecond paragraph';
    const bodyFile = path.join(fixture.root, 'description.md');
    fs.writeFileSync(bodyFile, body);
    const pushes = fixture.recordPushHooks();
    fixture.clearCalls();
    const args = [
      'submit',
      '--title',
      'Published title',
      '--body-file',
      bodyFile,
      '--reviewers',
      'alice',
      '--assignees',
      '@me',
      '--publish',
    ];

    expect(fixture.succeed(...args, '--dry-run'))
      .to.include('feature (Create)')
      .and.include('PR only (already published): feature');
    expect(prWrites(fixture)).to.deep.equal([]);
    fixture.succeed(...args);

    expect(pushes()).to.deep.equal([]);
    expect(fixture.remoteSha('feature')).to.equal(head);
    expect(fixture.git('ls-remote', '--heads', 'origin')).to.equal(remoteHeads);
    const [pr] = fixture.prs();
    expect(pr).to.include({
      headRefName: 'feature',
      baseRefName: 'main',
      title: 'Published title',
      isDraft: false,
    });
    expect(pr.body).to.include(body).and.include('#### PR Dependency Tree');
    expect(pr.reviewRequests).to.deep.equal([{ login: 'alice' }]);
    expect(pr.assignees).to.deep.equal([{ login: 'fixture-user' }]);
  });

  for (const action of ['open', 'update']) {
    it(`refuses to ${action} a PR if only a different mapped remote branch matches`, () => {
      fixture.branch('feature', 'main');
      const localHead = fixture.git('rev-parse', 'feature');
      fixture.git(
        'push',
        'origin',
        'main:refs/heads/feature',
        'feature:refs/heads/mapped'
      );
      fixture.git(
        'config',
        'remote.origin.push',
        'refs/heads/feature:refs/heads/mapped'
      );
      if (action === 'update')
        fixture.setPrs([
          {
            number: 1,
            url: 'https://github.com/fixture/submit/pull/1',
            headRefName: 'feature',
            baseRefName: 'main',
            title: 'Current title',
            body: 'Current description',
            state: 'OPEN',
            isDraft: true,
            reviewDecision: 'REVIEW_REQUIRED',
            reviewRequests: [],
          },
        ]);
      expect(fixture.remoteSha('mapped')).to.equal(localHead);
      expect(fixture.remoteSha('feature')).not.to.equal(localHead);
      const remoteHeads = fixture.git('ls-remote', '--heads', 'origin');
      const prs = fixture.prs();
      const pushes = fixture.recordPushHooks();
      fixture.clearCalls();

      const result = fixture.cli('submit', '--title', 'Approved title');

      expect(result.status, result.stdout + result.stderr).to.equal(1);
      expect(result.stderr).to.include(
        'Remote PR source feature does not confirm the planned commit'
      );
      expect(pushes()).to.deep.equal([]);
      expect(fixture.git('ls-remote', '--heads', 'origin')).to.equal(
        remoteHeads
      );
      expect(fixture.prs()).to.deep.equal(prs);
      expect(prWrites(fixture)).to.deep.equal([]);
    });
  }

  it('applies scoped metadata, draft, base and role changes without pushes', () => {
    fixture.branch('base', 'main');
    fixture.branch('child', 'base');
    fixture.succeed('submit', '--publish');
    const [initialBase, initialChild] = fixture.prs();
    const base = {
      ...initialBase,
      title: 'Current base title',
      body: `Current base description${initialBase.body}`,
      reviewRequests: [{ login: 'existing-reviewer' }],
      assignees: [{ login: 'existing-assignee' }],
    };
    const child = {
      ...initialChild,
      baseRefName: 'main',
      isDraft: true,
      reviewRequests: [{ login: 'child-reviewer' }],
      assignees: [{ login: 'child-assignee' }],
    };
    fixture.setPrs([base, child]);
    const remoteHeads = fixture.git('ls-remote', '--heads', 'origin');
    const body = 'New child description';
    const bodyFile = path.join(fixture.root, 'description.md');
    fs.writeFileSync(bodyFile, body);
    const pushes = fixture.recordPushHooks();
    fixture.clearCalls();
    const args = [
      'submit',
      '--title',
      'New child title',
      '--body-file',
      bodyFile,
      '--publish',
      '--roles-branch',
      'base',
      '--reviewers',
      'alice',
      '--assignees',
      '@me',
    ];

    expect(fixture.succeed(...args, '--dry-run'))
      .to.include('child (New parent)')
      .and.include('PR only (already published): base, child');
    expect(fixture.prs()).to.deep.equal([base, child]);
    expect(prWrites(fixture)).to.deep.equal([]);
    fixture.succeed(...args);

    expect(pushes()).to.deep.equal([]);
    expect(fixture.git('ls-remote', '--heads', 'origin')).to.equal(remoteHeads);
    const [updatedBase, updatedChild] = fixture.prs();
    expect(updatedBase).to.deep.equal({
      ...base,
      reviewRequests: [...base.reviewRequests, { login: 'alice' }],
      assignees: [...base.assignees, { login: 'fixture-user' }],
    });
    expect(updatedChild).to.deep.equal({
      ...child,
      baseRefName: 'base',
      title: 'New child title',
      body: `${body}${initialChild.body}`,
      isDraft: false,
    });
  });

  it('repairs only the stale footer and performs no redundant writes on retry', () => {
    fixture.branch('base', 'main');
    fixture.branch('child', 'base');
    fixture.succeed('submit');
    const [base, initialChild] = fixture.prs();
    const child = {
      ...initialChild,
      body: `Fresh child description${initialChild.body}\n\nBot summary`,
    };
    const description = 'Fresh base description';
    fixture.setPrs([{ ...base, body: description }, child]);
    const remoteHeads = fixture.git('ls-remote', '--heads', 'origin');
    const pushes = fixture.recordPushHooks();
    fixture.clearCalls();

    expect(fixture.succeed('submit', '--dry-run')).to.include(
      'Dependency footers to repair: base (#1)'
    );
    expect(prWrites(fixture)).to.deep.equal([]);
    fixture.succeed('submit');

    const expected = [{ ...base, body: `${description}${base.body}` }, child];
    expect(fixture.prs()).to.deep.equal(expected);
    expect(prWrites(fixture).map((call) => call[2])).to.deep.equal(['1']);
    fixture.clearCalls();
    fixture.succeed('submit');
    expect(prWrites(fixture)).to.deep.equal([]);
    expect(fixture.prs()).to.deep.equal(expected);
    expect(pushes()).to.deep.equal([]);
    expect(fixture.git('ls-remote', '--heads', 'origin')).to.equal(remoteHeads);
  });
});

function prWrites(fixture: SubmitCliFixture): string[][] {
  return fixture
    .calls()
    .filter(
      ([command, action]) =>
        command === 'pr' && ['create', 'edit', 'ready'].includes(action)
    );
}

import yargs from 'yargs';
import { submitAction } from '../actions/submit/submit_action';
import { SCOPE } from '../lib/engine/scope_spec';
import { ExitFailedError } from '../lib/errors';
import { graphite } from '../lib/runner';
import { globalArgumentsOptions } from '../lib/global_arguments';

const args = {
  'body-file': {
    describe:
      'Set the starting PR description from a UTF-8 file; an empty file clears it.',
    type: 'string',
  },
  title: {
    describe:
      'Set the PR title only for the starting branch, including without new commits.',
    type: 'string',
  },
  stack: {
    describe:
      'Submit the current branch and all of its descendants, in addition to its ancestors.',
    type: 'boolean',
    default: false,
    alias: 's',
  },
  draft: {
    describe:
      'Create draft PRs or mark existing PRs as draft. Conflicts with --publish.',
    type: 'boolean',
    default: false,
    alias: 'd',
  },
  publish: {
    describe:
      'Create ready PRs or publish existing drafts, including without interaction. Without --draft/--publish, new non-interactive PRs default to draft.',
    type: 'boolean',
    default: false,
    alias: 'p',
  },
  edit: {
    describe:
      'Edit PR fields inline. If --no-interactive is true, this is automatically set to false.',
    type: 'boolean',
    alias: 'e',
  },
  'no-edit': {
    type: 'boolean',
    describe: "Don't edit PR fields inline. Takes precedence over --edit",
    demandOption: false,
    default: false,
    alias: 'n',
  },
  reviewers: {
    describe:
      'Add reviewers without removing existing requests, using comma-separated users or organization/team names. Applies to every selected PR unless --roles-branch is set. Without an argument, prompt per target PR.',
    type: 'string',
    alias: 'r',
  },
  assignees: {
    describe:
      'Add comma-separated GitHub users as assignees, including @me for the authenticated user. Applies to every selected PR unless --roles-branch is set.',
    type: 'string',
  },
  'roles-branch': {
    describe:
      'Add reviewers and assignees only to this exact selected branch PR, without narrowing the submission scope.',
    type: 'string',
  },
  'dry-run': {
    describe:
      'Reports the PRs that would be submitted and terminates. No branches are pushed and no PRs are opened or updated.',
    type: 'boolean',
    default: false,
  },
  confirm: {
    describe:
      'Reports the PRs that would be submitted and asks for confirmation before pushing branches and opening/updating PRs. If either of --no-interactive or --dry-run is passed, this flag is ignored.',
    type: 'boolean',
    default: false,
    alias: 'c',
  },
  select: {
    describe:
      'Reports the PRs that would be submitted and asks the user to select which should be updated/created. If either of --no-interactive or --dry-run is passed, this flag is ignored.',
    type: 'boolean',
    default: false,
  },
  'update-only': {
    describe: 'Only update the PRs that have been already been submitted.',
    type: 'boolean',
    default: false,
    alias: 'u',
  },
  force: {
    describe:
      'Force push: overwrites the remote branch with your local branch. Otherwise defaults to --force-with-lease.',
    type: 'boolean',
    default: false,
    alias: 'f',
  },
  always: {
    describe:
      'Always push updates, even if the branch has not changed. Can be helpful for fixing an inconsistent Anthracite stack view on Web/GitHub resulting from downtime/a bug.',
    type: 'boolean',
    default: false,
  },
  branch: {
    describe: 'Which branch to run this command from (default: current branch)',
    type: 'string',
  },
} as const;
type argsT = yargs.Arguments<yargs.InferredOptionTypes<typeof args>>;

export const command = 'submit';
export const aliases = ['s'];
export const canonical = 'submit';
export const description =
  'Push branch updates to GitHub and create or update pull requests. A verified already published head skips the push unless --always is set. By default selects the current branch and its ancestors. Pass --stack to also submit descendants. Frozen branches are skipped; editable descendants keep their frozen parent as an existing base.';
export const builder = args;
export const handler = async (argv: argsT): Promise<void> => {
  const rawArguments = process.argv.slice(2);
  const separator = rawArguments.indexOf('--');
  if (
    (argv.title !== undefined || argv['body-file'] !== undefined) &&
    // Preserve edit intent before --no-edit negates it, using the same grammar.
    yargs(rawArguments.slice(0, separator === -1 ? undefined : separator))
      .options(args)
      .options(globalArgumentsOptions)
      .parserConfiguration({ 'boolean-negation': false })
      .help(false)
      .version(false)
      .exitProcess(false)
      .parseSync().edit
  )
    throw new ExitFailedError(
      '--edit cannot be combined with explicit PR metadata.'
    );
  await graphite(argv, canonical, async (context) => {
    await submitAction(
      {
        title: argv.title,
        bodyFile: argv['body-file'],
        scope: argv.stack ? SCOPE.STACK : SCOPE.DOWNSTACK,
        editPRFieldsInline: !argv['no-edit'] && argv.edit,
        draft: argv.draft,
        publish: argv.publish,
        dryRun: argv['dry-run'],
        updateOnly: argv['update-only'],
        reviewers: argv.reviewers,
        assignees: argv.assignees,
        rolesBranch: argv['roles-branch'],
        confirm: argv.confirm,
        forcePush: argv.force,
        select: argv.select,
        always: argv.always,
        branch: argv.branch,
      },
      context
    );
  });
};

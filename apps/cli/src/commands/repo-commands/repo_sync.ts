import yargs from 'yargs';
import { syncAction } from '../../actions/sync/sync';
import { abandonSync } from '../../actions/sync/sync_abandon';
import { archiveSyncReconciliation } from '../../actions/sync/sync_reconciliation_archive';
import { TGlobalArguments } from '../../lib/global_arguments';
import { graphite } from '../../lib/runner';

const args = {
  abort: {
    describe:
      'End only the owned sync locally, retaining reached work and recovery evidence, even after raw Git abort; residual conflicts/files still require deliberate handling.',
    type: 'boolean',
    default: false,
  },
  'archive-reconciliation': {
    describe:
      'Archive a pending reconciliation by its exact surviving branch name. This retains commits and tracking data and prints local archive refs for git log. Use --dry-run to inspect, then confirm in a terminal or with --yes. --abort ends an active sync.',
    type: 'string',
    requiresArg: true,
  },
  'dry-run': {
    describe: 'Preview an archive without changing local state.',
    type: 'boolean',
  },
  yes: {
    describe: 'Confirm only the named reconciliation archive.',
    type: 'boolean',
  },
  pull: {
    describe: `Pull the trunk branch from remote.`,
    demandOption: false,
    default: true,
    type: 'boolean',
    alias: 'p',
  },
  delete: {
    describe: `Delete branches which have been merged.`,
    demandOption: false,
    default: true,
    type: 'boolean',
    alias: 'd',
  },
  'delete-all': {
    describe: `Confirm eligible local merged/closed branch cleanup only; does not authorize trunk reset or feature overwrite. Ignored with --no-delete.`,
    demandOption: false,
    default: false,
    type: 'boolean',
  },
  'show-delete-progress': {
    describe: `Show progress through merged branches.`,
    demandOption: false,
    default: false,
    type: 'boolean',
  },
  force: {
    describe: `Don't prompt for confirmation before deleting a branch or resetting trunk to remote.`,
    demandOption: false,
    default: false,
    type: 'boolean',
    alias: 'f',
  },
  restack: {
    describe: `Repair affected tracked branches across the configured trunk. Use --no-restack to defer local maintenance.`,
    demandOption: false,
    default: true,
    type: 'boolean',
    alias: 'r',
  },
} as const;
type argsT = yargs.Arguments<yargs.InferredOptionTypes<typeof args>> &
  TGlobalArguments;

export const command = 'sync';
export const canonical = 'repo sync';
export const aliases = ['s'];
export const description =
  'Refresh existing tracked open-PR feature heads across the configured trunk, pull trunk, clean eligible merged/closed branches and repair affected tracked stacks by default. Preserve verified unpublished local commits and equivalent restacks; publication remains separate. No-pull skips only trunk; no-delete suppresses cleanup. Explicit force may reset a divergent trunk, but never authorizes feature overwrite.';
export const builder = args;
export const handler = async (argv: argsT): Promise<void> => {
  const archive = argv['archive-reconciliation'];
  const hasArchiveOptions =
    argv['dry-run'] !== undefined || argv.yes !== undefined;
  if (argv.abort || archive !== undefined || hasArchiveOptions) {
    const conflict = process.argv.slice(2).find((value) => {
      if (!value.startsWith('--')) return /^-[^-]*[pdfr]/.test(value);
      const option = value
        .slice(2)
        .split('=')[0]
        .replace(/^no-/, '')
        .replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      return [
        'p',
        'pull',
        'd',
        'delete',
        'delete-all',
        'show-delete-progress',
        'f',
        'force',
        'r',
        'restack',
      ].includes(option);
    });
    try {
      if (archive !== undefined) {
        if (argv.abort || conflict) {
          throw new Error(
            `--archive-reconciliation cannot be combined with --abort or explicit sync options${
              conflict ? ` (${conflict})` : ''
            }.`
          );
        }
        await archiveSyncReconciliation({
          branch: archive,
          dryRun: argv['dry-run'] ?? false,
          yes: argv.yes ?? false,
          interactive: argv.interactive,
          quiet: argv.quiet,
        });
        return;
      }
      if (hasArchiveOptions) {
        throw new Error(
          '--dry-run and --yes require --archive-reconciliation.'
        );
      }
      if (conflict)
        throw new Error(
          `--abort cannot be combined with explicit sync options (${conflict}).`
        );
      abandonSync();
    } catch (error) {
      process.stderr.write(
        `ERROR: ${error instanceof Error ? error.message : String(error)}\n`
      );
      process.exitCode = 1;
    }
    return;
  }
  return graphite(argv, canonical, async (context) => {
    await syncAction(
      {
        pull: argv.pull,
        force: argv.force,
        delete: argv.delete,
        deleteAll: argv['delete-all'],
        showDeleteProgress: argv['show-delete-progress'],
        restack: argv.restack,
        debug: Boolean(argv.debug),
      },
      context
    );
  });
};

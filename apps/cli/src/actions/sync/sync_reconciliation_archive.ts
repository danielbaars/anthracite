import { getCacheLock } from '../../lib/engine/cache_lock';
import { retireSyncReconciliation } from '../../lib/engine/sync_reconciliation';
import { ExitFailedError, KilledError } from '../../lib/errors';
import { resolveInteractionPolicy } from '../../lib/interaction_policy';
import { gtPrompts } from '../../lib/utils/prompts_helpers';
import {
  archiveGit,
  planSyncReconciliationArchive,
} from './sync_reconciliation_archive_plan';

export async function archiveSyncReconciliation(options: {
  readonly branch: string;
  readonly dryRun: boolean;
  readonly yes: boolean;
  readonly interactive?: boolean;
  readonly quiet?: boolean;
}): Promise<void> {
  const plan = planSyncReconciliationArchive(options.branch);
  const { entry } = plan.record;
  const { locations } = plan;
  process.stdout.write(
    `Archive reconciliation for ${entry.branch} (PR #${entry.pullRequest}):\n` +
      `${plan.retirementLines.join('\n')}\n` +
      `  Retire active tracking for both branches and clear this pending entry.\n` +
      `  Recovery record: ${locations.root}/record\n` +
      '  Local only. Pull requests and remote branches are untouched.\n'
  );
  if (options.dryRun) return;
  if (!options.yes && !(await confirmArchive(options))) return;

  const lock = getCacheLock();
  lock.lock(Date.now());
  try {
    const current = planSyncReconciliationArchive(options.branch);
    if (
      current.state.revision !== plan.state.revision ||
      current.locations.root !== locations.root ||
      JSON.stringify(current.guardedUpdates) !==
        JSON.stringify(plan.guardedUpdates)
    ) {
      throw new ExitFailedError(
        'The archive plan changed after preview; inspect a fresh plan.'
      );
    }
    const receipt = archiveGit(['hash-object', '-w', '--stdin'], {
      input: JSON.stringify(current.record),
    });
    retireSyncReconciliation(current.state, entry, {
      archival: true,
      updates: [
        ...current.archiveRefs.map(([ref, oid]) => `create ${ref}\0${oid}\0`),
        `create ${locations.root}/record\0${receipt}\0`,
        ...current.guardedUpdates,
      ],
    });
  } finally {
    lock.release();
  }
  process.stdout.write(
    `Archived reconciliation for ${entry.branch}. Inspect the saved tips with:\n` +
      `  git log ${locations.survivor}\n` +
      `  git log ${locations.formerParent}\n` +
      `  git cat-file -p ${locations.root}/record\n`
  );
}

async function confirmArchive(options: {
  readonly interactive?: boolean;
  readonly quiet?: boolean;
}): Promise<boolean> {
  if (!resolveInteractionPolicy(options).canPrompt) {
    throw new ExitFailedError(
      'Specify --yes to archive this reconciliation without an interactive confirmation.'
    );
  }
  try {
    const result = await gtPrompts({
      type: 'confirm',
      name: 'confirmed',
      message: 'Archive these two local branches?',
      initial: false,
    });
    if (result.confirmed === true) return true;
  } catch (error) {
    if (!(error instanceof KilledError)) throw error;
  }
  process.stdout.write('Archive cancelled. Pending reconciliation retained.\n');
  return false;
}

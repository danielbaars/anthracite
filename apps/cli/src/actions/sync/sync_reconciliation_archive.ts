import { planSyncReconciliationStateRetirement } from '../../lib/engine/sync_reconciliation';
import { ExitFailedError, KilledError } from '../../lib/errors';
import { resolveInteractionPolicy } from '../../lib/interaction_policy';
import { gtPrompts } from '../../lib/utils/prompts_helpers';
import { readSyncReconciliationArchive } from './sync_reconciliation_archive_complete';
import {
  releaseInterruptedArchiveLock,
  withArchiveLock,
} from './sync_reconciliation_archive_lock';
import {
  ArchivePlan,
  archiveGit,
  archiveLocations,
  archiveRefRevision,
  assertArchiveParticipants,
  planSyncReconciliationArchive,
  verifyArchiveRef,
} from './sync_reconciliation_archive_plan';
import {
  commitPreparedArchiveRefs,
  withArchiveWorktreeHeads,
} from './sync_reconciliation_archive_worktrees';

export async function archiveSyncReconciliation(options: {
  readonly branch: string;
  readonly dryRun: boolean;
  readonly yes: boolean;
  readonly interactive?: boolean;
  readonly quiet?: boolean;
}): Promise<void> {
  const previous = readSyncReconciliationArchive(options.branch);
  if (previous?.completed) {
    const completed = archiveLocations(previous.record);
    if (options.yes && !options.dryRun) {
      releaseInterruptedArchiveLock(completed.root);
    }
    printArchive(
      `Already archived reconciliation for ${options.branch}`,
      completed
    );
    return;
  }
  const plan = planSyncReconciliationArchive(options.branch, previous?.record);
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

  await withArchiveLock(locations.root, async () => {
    const receipt = archiveGit(['hash-object', '-w', '--stdin'], {
      input: JSON.stringify(plan.record),
    });
    const { stateUpdate } = planSyncReconciliationStateRetirement(
      plan.state,
      entry
    );
    const receiptRef = `${locations.root}/record`;
    const receiptGuard = verifyArchiveRef(receiptRef, receipt);
    await withArchiveWorktreeHeads(async (recheckWorktrees) => {
      const current = recheckArchivePlan(plan);
      if (!readSyncReconciliationArchive(entry.branch)) {
        updateArchiveRefs([
          current.stateGuard,
          ...current.guards,
          ...verifyOriginals(current),
          `create ${receiptRef}\0${receipt}\0`,
        ]);
      }
      updateArchiveRefs([
        current.stateGuard,
        ...current.guards,
        ...verifyOriginals(current),
        receiptGuard,
        ...current.archiveUpdates,
      ]);

      const prepared = recheckArchivePlan(plan);
      const archiveGuards = prepared.archiveRefs.map(([ref, oid]) =>
        verifyArchiveRef(ref, oid)
      );
      await commitPreparedArchiveRefs(
        [
          prepared.stateGuard,
          ...prepared.guards,
          receiptGuard,
          ...archiveGuards,
          ...prepared.originals.map(([ref, revision]) =>
            revision ? `delete ${ref}\0${revision}\0` : verifyArchiveRef(ref)
          ),
        ],
        () => {
          recheckWorktrees();
          assertArchiveParticipants(
            prepared.record.entry,
            prepared.state.entries
          );
        }
      );

      try {
        recheckWorktrees();
        const retired = readPendingPlan(entry.branch);
        if (
          retired.state.revision !== plan.state.revision ||
          retired.locations.root !== locations.root ||
          retired.originals.some(([, revision]) => revision)
        )
          throw new ExitFailedError(
            'Archive retirement changed; retry with a fresh preview.'
          );
        await commitPreparedArchiveRefs(
          [
            ...retired.guards,
            ...verifyOriginals(retired),
            receiptGuard,
            ...archiveGuards,
            ...retired.pinUpdates,
            stateUpdate,
          ],
          recheckWorktrees
        );
      } catch (error) {
        try {
          recheckWorktrees();
        } catch {
          restoreArchiveOriginals(prepared, [receiptGuard, ...archiveGuards]);
        }
        throw error;
      }
    });
  });
  printArchive(`Archived reconciliation for ${entry.branch}`, locations);
}

function verifyOriginals(plan: ArchivePlan): string[] {
  return plan.originals.map(([ref, revision]) =>
    verifyArchiveRef(ref, revision)
  );
}

function readPendingPlan(branch: string): ArchivePlan {
  return planSyncReconciliationArchive(
    branch,
    readSyncReconciliationArchive(branch)?.record
  );
}

function recheckArchivePlan(plan: ArchivePlan): ArchivePlan {
  const current = readPendingPlan(plan.record.entry.branch);
  if (
    current.state.revision !== plan.state.revision ||
    current.locations.root !== plan.locations.root ||
    JSON.stringify(current.originals) !== JSON.stringify(plan.originals)
  ) {
    throw new ExitFailedError(
      'The archive plan changed after preview; inspect a fresh plan.'
    );
  }
  return current;
}

function updateArchiveRefs(updates: readonly string[]): void {
  archiveGit(
    [
      '-c',
      'core.hooksPath=/dev/null',
      'update-ref',
      '--no-deref',
      '--stdin',
      '-z',
    ],
    { input: ['start\0', ...updates, 'prepare\0', 'commit\0'].join('') }
  );
}

function restoreArchiveOriginals(
  plan: ArchivePlan,
  evidence: readonly string[]
): void {
  const updates = plan.originals.map(([ref, revision]) => {
    const current = archiveRefRevision(ref);
    if (current && current !== revision) {
      throw new ExitFailedError(
        `Worktrees changed and ${ref} differs from the original; retained archive evidence must be inspected.`
      );
    }
    return current || !revision
      ? verifyArchiveRef(ref, revision)
      : `create ${ref}\0${revision}\0`;
  });
  updateArchiveRefs([plan.stateGuard, ...evidence, ...updates]);
}

function printArchive(
  message: string,
  locations: ReturnType<typeof archiveLocations>
): void {
  process.stdout.write(
    `${message}. Inspect the saved tips with:\n` +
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

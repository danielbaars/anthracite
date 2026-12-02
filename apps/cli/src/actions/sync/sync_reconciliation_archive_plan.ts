import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import {
  getSyncReconciliationPins,
  projectSyncReconciliationDisplay,
  ReconciliationState,
  readSyncReconciliation,
  reconciliationBranchName,
  SyncReconciliation,
  syncReconciliationEntrySchema,
} from '../../lib/engine/sync_reconciliation';
import { ExitFailedError } from '../../lib/errors';
import { getCurrentBranchName } from '../../lib/git/branch_ops';
import { gitEnvironmentOverrides } from '../../lib/git/environment_overrides';
import { runGitCommand } from '../../lib/git/runner';
import { getOtherWorktreeBranches } from '../../lib/git/worktrees';
import { assertNoPendingLanding } from '../../lib/landing_progress';
import { repoConfigFactory } from '../../lib/spiffy/repo_config_spf';
import { getRecoveryFile, getRecoveryIdentity } from './get_recovery';

const oid = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u);
const tracking = z.object({
  parentBranchName: reconciliationBranchName.optional(),
  parentBranchRevision: oid.optional(),
  prInfo: z.object({ number: z.number().optional() }).optional(),
});

export const syncReconciliationArchiveSchema = z
  .object({
    version: z.literal(1),
    entry: syncReconciliationEntrySchema,
    formerParentMetadata: oid,
  })
  .strict();
export type SyncReconciliationArchive = z.infer<
  typeof syncReconciliationArchiveSchema
>;
type ArchivePlan = {
  readonly state: ReconciliationState;
  readonly record: SyncReconciliationArchive;
  readonly locations: ReturnType<typeof archiveLocations>;
  readonly archiveRefs: readonly (readonly [string, string])[];
  readonly retirementLines: readonly string[];
  readonly guardedUpdates: readonly string[];
};

const archiveNamespace = 'refs/gt-metadata/sync-reconciliation-archive';
const digest = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

export function archivePrefix(branch: string): string {
  return `${archiveNamespace}/${digest(branch)}`;
}

export function archiveLocations(record: SyncReconciliationArchive): {
  readonly root: string;
  readonly survivor: string;
  readonly formerParent: string;
} {
  const identity = digest(JSON.stringify(record));
  const branchRoot = `archive/reconciliation/${identity}`;
  return {
    root: `${archivePrefix(record.entry.branch)}/${identity}`,
    survivor: `${branchRoot}/survivor`,
    formerParent: `${branchRoot}/former-parent`,
  };
}

export function archiveEvidenceRefs(
  record: SyncReconciliationArchive
): readonly (readonly [string, string])[] {
  const { entry, formerParentMetadata } = record;
  const locations = archiveLocations(record);
  return [
    [`refs/heads/${locations.survivor}`, entry.head],
    [`refs/heads/${locations.formerParent}`, entry.formerParentHead],
    [`${locations.root}/survivor-metadata`, entry.metadata],
    [`${locations.root}/former-parent-metadata`, formerParentMetadata],
    ...[...getSyncReconciliationPins(entry)]
      .filter(([ref]) => ref.includes('/commits/'))
      .map(
        ([, revision]) =>
          [`${locations.root}/commits/${revision}`, revision] as const
      ),
  ];
}

export function archiveGit(
  args: readonly string[],
  options?: { readonly allowMissing?: boolean; readonly input?: string }
): string {
  return runGitCommand({
    args: ['--no-replace-objects', ...args],
    options: {
      input: options?.input,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' },
    },
    onError: options?.allowMissing ? 'ignore' : 'throw',
    resource: 'syncReconciliationArchive',
  });
}

export function archiveRefRevision(ref: string): string {
  if (archiveGit(['symbolic-ref', '--quiet', ref], { allowMissing: true })) {
    throw new ExitFailedError(`Cannot archive with symbolic reference ${ref}.`);
  }
  return archiveGit(['show-ref', '--verify', '--hash', ref], {
    allowMissing: true,
  });
}

export function planSyncReconciliationArchive(branch: string): ArchivePlan {
  if (!reconciliationBranchName.safeParse(branch).success) {
    throw new ExitFailedError('Specify the exact surviving branch name.');
  }
  assertArchiveAvailable();
  const state = readSyncReconciliation();
  const entries = state.entries.filter((entry) => entry.branch === branch);
  if (entries.length !== 1) {
    throw new ExitFailedError(
      `Expected one pending reconciliation for ${branch}. Use an log to inspect pending entries.`
    );
  }
  const [entry] = entries;
  const names = [entry.branch, entry.formerParent];
  const config = repoConfigFactory.load(undefined, { preserveInvalid: true });
  const trunk = config.data.trunk;
  if (!trunk || names.includes(trunk) || entry.branch === entry.formerParent) {
    throw new ExitFailedError(`Invalid archive participants for ${branch}.`);
  }
  assertArchiveParticipants(entry, state.entries);
  const { formerParentMetadata, originalHeads, originalRefs } =
    verifyParticipants(entry);
  const record: SyncReconciliationArchive = {
    version: 1,
    entry,
    formerParentMetadata,
  };
  const locations = archiveLocations(record);
  const pins = [...getSyncReconciliationPins(entry)];
  for (const [ref, revision] of pins) {
    const type = ref.includes('/commits/') ? 'commit' : 'blob';
    if (
      archiveRefRevision(ref) !== revision ||
      archiveGit(['cat-file', '-t', revision], { allowMissing: true }) !== type
    ) {
      throw new ExitFailedError(
        `Missing or changed pinned evidence for ${branch}: ${ref}.`
      );
    }
  }
  const archiveRefs = archiveEvidenceRefs(record);
  const unusedArchiveTracking = [
    locations.survivor,
    locations.formerParent,
  ].map((name) => `refs/branch-metadata/${name}`);
  const conflicts = archiveRefs
    .map(([ref]) => ref)
    .concat(`${locations.root}/record`, unusedArchiveTracking);
  const occupied = conflicts.find((ref) => archiveRefRevision(ref));
  if (occupied)
    throw new ExitFailedError(`Archive reference already exists: ${occupied}.`);
  const retirementLines = originalHeads.map(([ref, revision], index) => {
    const destination =
      index === 0 ? locations.survivor : locations.formerParent;
    return `  ${
      revision ? 'Retire' : 'Already missing:'
    } ${ref} -> ${destination}`;
  });
  const guardedUpdates = [
    ...originalRefs.map(([ref, revision]) =>
      revision ? `delete ${ref}\0${revision}\0` : `verify ${ref}\0\0`
    ),
    ...unusedArchiveTracking.map((ref) => `verify ${ref}\0\0`),
  ];
  return {
    state,
    record,
    locations,
    archiveRefs,
    retirementLines,
    guardedUpdates,
  };
}

function verifyParticipants(entry: SyncReconciliation): {
  readonly formerParentMetadata: string;
  readonly originalHeads: readonly (readonly [string, string])[];
  readonly originalRefs: readonly (readonly [string, string])[];
} {
  const originalHeads = [
    { name: entry.branch, head: entry.head },
    { name: entry.formerParent, head: entry.formerParentHead },
  ].map(({ name, head }) => {
    const ref = `refs/heads/${name}`;
    const revision = archiveRefRevision(ref);
    if (revision && revision !== head) {
      throw new ExitFailedError(
        `Original branch ${name} is missing or changed; reconciliation retained.`
      );
    }
    return [ref, revision] as const;
  });
  const survivorMetadataRef = `refs/branch-metadata/${entry.branch}`;
  const activeSurvivorMetadata = archiveRefRevision(survivorMetadataRef);
  const survivorMetadata =
    activeSurvivorMetadata || (originalHeads[0][1] ? '' : entry.metadata);
  const parentMetadata = archiveRefRevision(
    `refs/branch-metadata/${entry.formerParent}`
  );
  const survivor = readTracking(survivorMetadata, entry.branch);
  const parent = readTracking(parentMetadata, entry.formerParent);
  if (
    survivorMetadata !== entry.metadata ||
    survivor.parentBranchName !== entry.formerParent ||
    survivor.parentBranchRevision !== entry.base ||
    (survivor.prInfo?.number !== undefined &&
      survivor.prInfo.number !== entry.pullRequest)
  ) {
    throw new ExitFailedError(
      `Tracking data for ${entry.branch} changed; reconciliation retained.`
    );
  }
  if (
    !parent.parentBranchName ||
    !parent.parentBranchRevision ||
    (parent.prInfo?.number !== undefined &&
      parent.prInfo.number !== entry.formerParentPr)
  ) {
    throw new ExitFailedError(
      `Could not verify tracking data for ${entry.formerParent}; reconciliation retained.`
    );
  }
  return {
    formerParentMetadata: parentMetadata,
    originalHeads,
    originalRefs: [
      ...originalHeads,
      [survivorMetadataRef, activeSurvivorMetadata],
      [`refs/branch-metadata/${entry.formerParent}`, parentMetadata],
    ],
  };
}

function readTracking(
  revision: string,
  branch: string
): z.infer<typeof tracking> {
  if (revision) {
    try {
      return tracking.parse(
        JSON.parse(archiveGit(['cat-file', 'blob', revision]))
      );
    } catch (error) {
      throw new ExitFailedError(
        `Could not read tracking data for ${branch}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
  return {};
}

function assertArchiveParticipants(
  entry: SyncReconciliation,
  entries: readonly SyncReconciliation[]
): void {
  const names = [entry.branch, entry.formerParent];
  const worktrees = new Map(getOtherWorktreeBranches());
  const current = getCurrentBranchName();
  if (current)
    worktrees.set(current, archiveGit(['rev-parse', '--show-toplevel']));
  for (const branch of names) {
    const worktree = worktrees.get(branch);
    if (worktree) {
      throw new ExitFailedError(
        `Cannot archive ${branch}: it is checked out in worktree ${worktree}.`
      );
    }
  }
  const liveBranches = archiveGit([
    'for-each-ref',
    '--format=%(refname:lstrip=2)',
    'refs/heads',
  ]).split('\n');
  const edges = liveBranches.filter(Boolean).flatMap((branchName) => {
    const revision = archiveRefRevision(`refs/branch-metadata/${branchName}`);
    const { parentBranchName } = readTracking(revision, branchName);
    return parentBranchName ? [{ branchName, parentBranchName }] : [];
  });
  for (const scope of projectSyncReconciliationDisplay(entries, edges)) {
    if (scope.entry !== entry) {
      const shared = names.find((name) => scope.branches.has(name));
      if (shared)
        throw new ExitFailedError(
          `Cannot archive ${shared}: pending reconciliation for ${scope.entry.branch} uses it.`
        );
      continue;
    }
    const dependents = [...scope.branches].filter(
      (name) => !names.includes(name) && liveBranches.includes(name)
    );
    if (dependents.length) {
      throw new ExitFailedError(
        `Cannot archive ${entry.branch}: dependent branches ${dependents
          .sort()
          .join(', ')} still need this history.`
      );
    }
  }
}

function assertArchiveAvailable(): void {
  if (gitEnvironmentOverrides.some((key) => process.env[key] !== undefined)) {
    throw new ExitFailedError(
      'Archive without Git repository or index overrides.'
    );
  }
  assertNoPendingLanding();
  if (fs.lstatSync(getRecoveryFile(), { throwIfNoEntry: false })) {
    throw new ExitFailedError(
      'Finish the active Anthracite operation before archiving reconciliation.'
    );
  }
  const { commonDirectory, gitDirectory } = getRecoveryIdentity();
  const worktreeAdmin = path.join(commonDirectory, 'worktrees');
  const directories = new Set([commonDirectory, gitDirectory]);
  if (fs.lstatSync(worktreeAdmin, { throwIfNoEntry: false })) {
    for (const directory of fs.readdirSync(worktreeAdmin, {
      withFileTypes: true,
    })) {
      if (directory.isDirectory())
        directories.add(path.join(worktreeAdmin, directory.name));
    }
  }
  for (const directory of directories) {
    const marker = [
      'rebase-merge',
      'rebase-apply',
      'MERGE_HEAD',
      'CHERRY_PICK_HEAD',
      'REVERT_HEAD',
      'BISECT_START',
      'sequencer',
    ].find((name) =>
      fs.lstatSync(path.join(directory, name), { throwIfNoEntry: false })
    );
    if (marker) {
      throw new ExitFailedError(
        `Active Git operation (${marker}) in ${directory}; reconciliation retained.`
      );
    }
  }
}

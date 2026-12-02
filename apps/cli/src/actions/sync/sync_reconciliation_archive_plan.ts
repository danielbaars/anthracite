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
  syncReconciliationStateRef,
} from '../../lib/engine/sync_reconciliation';
import { ExitFailedError } from '../../lib/errors';
import { getCurrentBranchName } from '../../lib/git/branch_ops';
import { gitEnvironmentOverrides } from '../../lib/git/environment_overrides';
import { CommandFailedError, runGitCommand } from '../../lib/git/runner';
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

const originalRoles = [
  'survivor',
  'formerParent',
  'survivorMetadata',
  'formerParentMetadata',
] as const;

export const syncReconciliationArchiveSchema = z
  .object({
    version: z.literal(1),
    entry: syncReconciliationEntrySchema,
    formerParentMetadata: oid,
    initiallyMissing: z.array(z.enum(originalRoles)),
  })
  .strict();
export type SyncReconciliationArchive = z.infer<
  typeof syncReconciliationArchiveSchema
>;
export type ArchivePlan = {
  readonly state: ReconciliationState;
  readonly record: SyncReconciliationArchive;
  readonly locations: ReturnType<typeof archiveLocations>;
  readonly archiveRefs: readonly (readonly [string, string])[];
  readonly retirementLines: readonly string[];
  readonly originals: readonly (readonly [string, string])[];
  readonly stateGuard: string;
  readonly guards: readonly string[];
  readonly archiveUpdates: readonly string[];
  readonly pinUpdates: readonly string[];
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

export function planSyncReconciliationArchive(
  branch: string,
  previous?: SyncReconciliationArchive
): ArchivePlan {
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
  if (archiveRefRevision(syncReconciliationStateRef) !== state.revision) {
    throw new ExitFailedError(
      'Pending reconciliation changed during archive planning.'
    );
  }
  const { formerParentMetadata, originalHeads, originalRefs } =
    verifyParticipants(entry, trunk, previous);
  const record: SyncReconciliationArchive = {
    version: 1,
    entry,
    formerParentMetadata,
    initiallyMissing:
      previous?.initiallyMissing ??
      originalRoles.filter((_, index) => !originalRefs[index][1]),
  };
  if (previous && JSON.stringify(record) !== JSON.stringify(previous)) {
    throw new ExitFailedError(
      `A new pending reconciliation for ${branch} overlaps a previous archive. Both records are preserved.`
    );
  }
  const locations = archiveLocations(record);
  const archiveRefs = archiveEvidenceRefs(record);
  const unusedArchiveTracking = [
    locations.survivor,
    locations.formerParent,
  ].map((name) => `refs/branch-metadata/${name}`);
  const archiveUpdates = planArchiveRefs({
    archiveRefs,
    receipt: `${locations.root}/record`,
    unusedArchiveTracking,
    retry: previous !== undefined,
  });
  const retirementLines = originalHeads.map(([ref, revision], index) => {
    const destination =
      index === 0 ? locations.survivor : locations.formerParent;
    return `  ${
      revision ? 'Retire' : 'Already missing:'
    } ${ref} -> ${destination}`;
  });
  return {
    state,
    record,
    locations,
    archiveRefs,
    retirementLines,
    originals: originalRefs,
    stateGuard: verifyArchiveRef(syncReconciliationStateRef, state.revision),
    guards: unusedArchiveTracking.map((ref) => verifyArchiveRef(ref)),
    archiveUpdates,
    pinUpdates: planSourcePins(
      state,
      entry,
      !archiveUpdates.some((update) => update.startsWith('create '))
    ),
  };
}

export function verifyArchiveRef(ref: string, revision = ''): string {
  return `verify ${ref}\0${revision}\0`;
}

function planArchiveRefs(options: {
  readonly archiveRefs: ArchivePlan['archiveRefs'];
  readonly receipt: string;
  readonly unusedArchiveTracking: readonly string[];
  readonly retry: boolean;
}): string[] {
  const allRefs = archiveGit(['for-each-ref', '--format=%(refname)']).split(
    '\n'
  );
  const expected = options.archiveRefs
    .map(([ref]) => ref)
    .concat(options.receipt, options.unusedArchiveTracking);
  for (const candidate of expected) {
    const conflict = allRefs.find(
      (ref) =>
        ref.startsWith(candidate + '/') ||
        candidate.startsWith(ref + '/') ||
        (ref === candidate &&
          (!options.retry || options.unusedArchiveTracking.includes(ref)))
    );
    if (conflict) {
      throw new ExitFailedError(
        `Archive reference already exists: ${conflict}.`
      );
    }
  }
  return options.archiveRefs.map(([ref, revision]) => {
    const actual = archiveRefRevision(ref);
    const type =
      ref.startsWith('refs/heads/') || ref.includes('/commits/')
        ? 'commit'
        : 'blob';
    if (
      actual &&
      (actual !== revision ||
        archiveGit(['cat-file', '-t', revision], { allowMissing: true }) !==
          type)
    ) {
      throw new ExitFailedError(
        `Archive reference ${ref} is missing or changed.`
      );
    }
    return actual
      ? verifyArchiveRef(ref, revision)
      : `create ${ref}\0${revision}\0`;
  });
}

function planSourcePins(
  state: ReconciliationState,
  entry: SyncReconciliation,
  archiveIsPrepared: boolean
): string[] {
  const shared = new Set(
    state.entries
      .filter((other) => other !== entry)
      .flatMap((other) => [...getSyncReconciliationPins(other).keys()])
  );
  return [...getSyncReconciliationPins(entry)].map(([ref, revision]) => {
    const actual = archiveRefRevision(ref);
    if (!actual && archiveIsPrepared && !shared.has(ref))
      return verifyArchiveRef(ref);
    const type = ref.includes('/commits/') ? 'commit' : 'blob';
    if (
      actual !== revision ||
      archiveGit(['cat-file', '-t', revision], { allowMissing: true }) !== type
    ) {
      throw new ExitFailedError(
        `Missing or changed pinned evidence for ${entry.branch}: ${ref}.`
      );
    }
    return shared.has(ref)
      ? verifyArchiveRef(ref, revision)
      : `delete ${ref}\0${revision}\0`;
  });
}

function verifyParticipants(
  entry: SyncReconciliation,
  trunk: string,
  previous?: SyncReconciliationArchive
): {
  readonly formerParentMetadata: string;
  readonly originalHeads: ArchivePlan['originals'];
  readonly originalRefs: ArchivePlan['originals'];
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
  const canResumeRetirement = previous
    ? archiveEvidenceRefs(previous).every(
        ([ref, oid]) => archiveRefRevision(ref) === oid
      )
    : false;
  const survivorMetadata =
    activeSurvivorMetadata ||
    (!originalHeads[0][1] || canResumeRetirement ? entry.metadata : '');
  const parentRef = `refs/branch-metadata/${entry.formerParent}`;
  const activeParentMetadata = archiveRefRevision(parentRef);
  const knownParentMetadata =
    entry.formerParentMetadata ?? previous?.formerParentMetadata;
  const parentMetadata =
    activeParentMetadata ||
    (!originalHeads[1][1] || canResumeRetirement
      ? knownParentMetadata ?? ''
      : '');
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
      parent.prInfo.number !== entry.formerParentPr) ||
    (knownParentMetadata
      ? parentMetadata !== knownParentMetadata
      : parent.parentBranchName !== entry.pullRequestBase ||
        parent.parentBranchName !== trunk ||
        !isArchiveAncestor(
          parent.parentBranchRevision,
          entry.formerParentHead
        ) ||
        !isArchiveAncestor(parent.parentBranchRevision, `refs/heads/${trunk}`))
  ) {
    throw new ExitFailedError(
      `Could not verify tracking data for ${entry.formerParent}; reconciliation retained.`
    );
  }
  const originalRefs = [
    ...originalHeads,
    [survivorMetadataRef, activeSurvivorMetadata],
    [parentRef, activeParentMetadata],
  ] satisfies ArchivePlan['originals'];
  const reappeared = originalRefs.find(
    ([, revision], index) =>
      revision && previous?.initiallyMissing.includes(originalRoles[index])
  );
  if (reappeared) {
    throw new ExitFailedError(
      `Original reference ${reappeared[0]} reappeared; the pending case and archive are preserved.`
    );
  }
  return { formerParentMetadata: parentMetadata, originalHeads, originalRefs };
}

function isArchiveAncestor(base: string, head: string): boolean {
  try {
    archiveGit(['merge-base', '--is-ancestor', base, head]);
    return true;
  } catch (error) {
    if (error instanceof CommandFailedError) return false;
    throw error;
  }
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

export function assertArchiveParticipants(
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
  const liveNames = new Set(liveBranches.filter(Boolean));
  const edges: { branchName: string; parentBranchName: string }[] = [];
  const reachable = new Set(liveNames);
  for (const branchName of reachable) {
    const revision = archiveRefRevision(`refs/branch-metadata/${branchName}`);
    const { parentBranchName } = readTracking(revision, branchName);
    if (!parentBranchName) continue;
    edges.push({ branchName, parentBranchName });
    reachable.add(parentBranchName);
  }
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
      (name) => !names.includes(name) && liveNames.has(name)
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

export function assertArchiveAvailable(): string[] {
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
  return [...directories].sort();
}

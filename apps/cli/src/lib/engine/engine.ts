import { runGitCommand } from '../git/runner';
import { uncommittedTrackedChangesPrecondition } from '../preconditions';
import { assertRestackFilesAvailable } from '../git/restack_files';
import { deleteLandedLeafRefs } from '../git/land_cleanup';
import { withFrozenCommitGuard } from '../git/frozen_commit';
import chalk from 'chalk';
import {
  DetachedError,
  NoBranchError,
  PreconditionsFailedError,
  RebaseCheckoutError,
  RebaseMetadataError,
} from '../errors';
import { TCommitOpts } from '../git/commit';
import { TCommitFormat } from '../git/commit_range';
import { TGit } from '../git/git';
import { FetchedBranchSource } from '../git/fetch_branch';
import { cuteString } from '../utils/cute_string';
import { TSplog } from '../utils/splog';
import {
  assertCachedMetaIsNotTrunk,
  assertCachedMetaIsValidAndNotTrunk,
  assertCachedMetaIsValidOrTrunk,
  TValidCachedMetaExceptTrunk,
} from './cached_meta';
import { composeCacheLoader } from './cache_loader';
import { TChangedFile, TStatusFile } from '../git/changed_files';
import {
  deleteMetadataRef,
  getMetadataRefList,
  TBranchPRInfo,
  writeMetadataRef,
  readMetadataRef,
  writeFrozenMetadata,
} from './metadata_ref';
import { validateOrFixParentBranchRevision } from './parse_branches_and_meta';
import { TScopeSpec } from './scope_spec';
import { publishFoldStackRefs } from '../git/fold_stack';
import { FileSplitPublication, publishFileSplitRefs } from '../git/file_split';
import { assertBranchEditable, assertBranchNotFrozen } from './frozen_branch';
import { assertBranchNotPendingReconciliation } from './sync_reconciliation';
import { sameMetadataExceptFrozen } from './metadata_comparison';
import { assertBranchesAvailableInWorktrees } from '../git/worktrees';

export type TEngine = {
  debug: string;
  persist: (discardChangedCache?: boolean) => void;
  clear: () => void;

  reset: (newTrunkName?: string) => void;
  rebuild: (newTrunkName?: string) => void;
  trunk: string;
  isTrunk: (branchName: string) => boolean;

  branchExists(branchName: string | undefined): branchName is string;
  allBranchNames: string[];
  isBranchTracked: (branchName: string) => boolean;
  isBranchFrozen: (branchName: string) => boolean;
  assertBranchEditable: (branchName: string) => void;
  setBranchesFrozen: (branchNames: readonly string[], frozen: boolean) => void;
  isDescendantOf: (branchName: string, parentBranchName: string) => boolean;
  trackBranch: (branchName: string, parentBranchName: string) => void;
  untrackBranch: (branchName: string) => void;

  currentBranch: string | undefined;
  currentBranchPrecondition: string;

  rebaseInProgress: () => boolean;
  detectStagedChanges: () => boolean;
  findRemoteBranch: () => string | undefined;
  getUnmergedFiles: () => string[];
  getRebaseHead: () => string | undefined;
  getUnstagedChanges: () => string;
  getStatus: () => TStatusFile[];
  logLong: () => void | Promise<void>;

  showCommits: (
    branchName: string,
    patch: boolean,
    shouldShowStat?: boolean
  ) => string;
  showDiff: (branchName: string, shouldShowStat?: boolean) => string;
  getDiff: (left: string, right: string | undefined) => string;
  getStackDiff: (branchName: string) => string;
  getParentOrPrev: (branchName: string) => string;
  getChangedFiles: (branchName: string) => TChangedFile[];
  getFileContents: (ref: string, file: string) => string;
  restoreFile: (file: string) => void;

  getRevision: (branchName: string) => string;
  getBaseRevision: (branchName: string) => string;
  getAllCommits: (branchName: string, format: TCommitFormat) => string[];

  getCommitDate: (branchName: string) => Promise<Date>;
  getCommitAuthor: (branchName: string) => Promise<string>;

  getPrInfo: (
    branchName: string,
    opts?: { readonly persisted?: boolean }
  ) => TBranchPRInfo | undefined;
  upsertPrInfo: (
    branchName: string,
    prInfo: Partial<TBranchPRInfo>
  ) => string | undefined;
  clearPrInfo: (branchName: string) => void;

  getChildren: (branchName: string) => string[];
  getChildrenPrecondition: (branchName: string) => string[];

  setParent: (
    branchName: string,
    parentBranchName: string,
    participants?: readonly string[]
  ) => string | undefined;
  getParent: (branchName: string) => string | undefined;
  getParentPrecondition: (branchName: string) => string;

  getRelativeStack: (branchName: string, scope: TScopeSpec) => string[];

  checkoutNewBranch: (branchName: string, parentBranchName?: string) => void;
  checkoutBranch: (
    branchName: string,
    opts?: { preserveIgnored?: boolean }
  ) => void;
  checkoutDetached: (revision: string) => void;
  renameCurrentBranch: (branchName: string) => void;
  foldCurrentBranch: (keep: boolean, participants?: readonly string[]) => void;
  foldStack: (
    chain: readonly string[],
    survivor: string,
    opts?: {
      readonly roots?: readonly string[];
      readonly participants?: readonly string[];
    }
  ) => void;
  deleteLandedLeaf: (
    branch: string,
    expected: { readonly head: string; readonly metadata: string }
  ) => void;
  deleteBranch: (
    branchName: string,
    beforeDelete?: () => void,
    participants?:
      | readonly string[]
      | {
          readonly participants: readonly string[];
          readonly onHeadDeleted: () => void;
        }
  ) => void;
  commit: (opts: TCommitOpts) => void;
  squashCurrentBranch: (opts: { message?: string; noEdit?: boolean }) => void;

  addAll: () => void;
  detach: () => void;
  unbranch: () => void;
  detachAndResetBranchChanges: () => void;
  applySplitToCommits: (args: {
    branchToSplit: string;
    branchNames: string[];
    branchPoints: number[];
  }) => void;
  applyFileSplit: (plan: FileSplitPublication) => void;
  forceCheckoutBranch: (branchToSplit: string) => void;

  restackBranch: (
    branchName: string,
    participants?: readonly string[],
    preserveOtherRefs?: boolean
  ) =>
    | {
        result: 'REBASE_CONFLICT';
        rebasedBranchBase: string;
      }
    | { result: 'REBASE_DONE' | 'REBASE_UNNEEDED' };

  applySyncReplacement: (plan: {
    readonly branch: string;
    readonly head: string;
    readonly publishedHead: string;
    readonly metadata: string;
  }) => void;
  reconcileSyncBranch: (
    plan: {
      readonly branch: string;
      readonly onto: string;
      readonly from: string;
      readonly metadata: string;
    },
    resume: boolean
  ) =>
    | { result: 'REBASE_CONFLICT' }
    | { result: 'REBASE_DONE'; head: string; metadata: string };

  rebaseInteractive: (branchName: string) =>
    | {
        result: 'REBASE_CONFLICT';
        rebasedBranchBase: string;
      }
    | { result: 'REBASE_DONE' };
  continueRebase: (
    parentBranchRevision: string,
    participants?: readonly string[],
    preserveOtherRefs?: boolean
  ) =>
    | {
        result: 'REBASE_DONE';
        branchName: string;
      }
    | { result: 'REBASE_CONFLICT' };
  abortRebase: () => void;

  isMergedIntoTrunk: (branchName: string) => boolean;
  isBranchFixed: (branchName: string) => boolean;
  isBranchEmpty: (branchName: string) => boolean;
  populateRemoteShas: () => Promise<void>;
  branchMatchesRemote: (branchName: string) => boolean;

  pushBranch: (branchName: string, forcePush: boolean) => void;
  pullTrunk: () => 'PULL_DONE' | 'PULL_UNNEEDED' | 'PULL_CONFLICT';
  applyTrunkUpdate: (snapshot: {
    readonly head: string;
    readonly previousHead: string;
    readonly sourceRef: string;
    readonly reset?: boolean;
  }) => void;
  hardReset: (sha?: string) => void;
  resetTrunkToRemote: () => void;
  clean: () => void;

  fetchBranch: (branchName: string, parentBranchName: string) => void;
  branchMatchesFetched: (branchName: string, head?: string) => boolean;
  fastForwardBranchFromFetched: (
    branchName: string,
    parentBranchName: string,
    options?: {
      prInfo?: Pick<TBranchPRInfo, 'number' | 'url'>;
      source?: FetchedBranchSource;
    }
  ) => boolean;
  checkoutBranchFromFetched: (
    branchName: string,
    parentBranchName: string,
    options?: { importFrozen?: boolean; source?: FetchedBranchSource }
  ) => void;
  rebaseBranchOntoFetched: (
    branchName: string,
    options?: { preserveOtherRefs?: boolean; source?: FetchedBranchSource }
  ) =>
    | {
        result: 'REBASE_CONFLICT';
        rebasedBranchBase: string;
      }
    | { result: 'REBASE_DONE' };
};

function assertFetchedCheckout(branch: string, head: string, git: TGit): void {
  assertBranchesAvailableInWorktrees([branch]);
  if (
    git.getCurrentBranchName() !== branch ||
    git.getShaOrThrow('HEAD') !== head ||
    git.getShaOrThrow(`refs/heads/${branch}`) !== head
  )
    throw new PreconditionsFailedError(
      `Physical checkout changed while getting ${branch}. Actual checkout: ${
        git.getCurrentBranchName() ?? 'detached HEAD'
      }. Inspect reached work before retrying.`
    );
}

function assertFetchedMetadata(
  branch: string,
  expected: string,
  git: TGit
): void {
  if (
    !sameMetadataExceptFrozen(
      git.getSha(`refs/branch-metadata/${branch}`),
      expected
    )
  )
    throw new PreconditionsFailedError(
      `${branch} tracking changed while getting the stack. Concurrent parent or PR metadata was preserved; inspect reached work before retrying.`
    );
}

function assertGetPublication(
  expected: { branchName: string; head: string; metadata: string },
  git: TGit
): void {
  if (
    git.getSha(`refs/heads/${expected.branchName}`) !== expected.head ||
    !sameMetadataExceptFrozen(
      git.getSha(`refs/branch-metadata/${expected.branchName}`),
      expected.metadata
    )
  )
    throw new PreconditionsFailedError(
      `${expected.branchName} publication changed after its write. The planned head, parent, base or PR metadata is incomplete; concurrent refs and metadata were preserved. Inspect reached work before retrying.`
    );
}

// eslint-disable-next-line max-lines-per-function
export function composeEngine({
  git,
  trunkName,
  currentBranchOverride,
  splog,
  noVerify,
  quiet = false,
  remote,
  restackCommitterDateIsAuthorDate,
  preserveMetadata = false,
  inspection: isInspection = false,
  previewPrInfo = false,
}: {
  git: TGit;
  trunkName?: string;
  currentBranchOverride?: string;
  splog: TSplog;
  noVerify: boolean;
  quiet?: boolean;
  remote: string;
  restackCommitterDateIsAuthorDate?: boolean;
  preserveMetadata?: boolean;
  readonly inspection?: boolean;
  readonly previewPrInfo?: boolean;
}): TEngine {
  const cacheLoader = composeCacheLoader(splog, preserveMetadata, isInspection);
  void cacheLoader;
  const originallyLoadedBranches = cacheLoader.loadCachedBranches(trunkName);
  const originalBranchState = JSON.stringify(originallyLoadedBranches);
  const previewedPrInfo = previewPrInfo
    ? new Map<string, TBranchPRInfo>()
    : undefined;
  let canPersistCache = !preserveMetadata;
  const cache = {
    currentBranch: currentBranchOverride ?? git.getCurrentBranchName(),
    branches: originallyLoadedBranches,
  };

  const assertTrunk = () => {
    if (!trunkName) {
      throw new PreconditionsFailedError(`No trunk found.`);
    }
    return trunkName;
  };

  const branchExists = (branchName: string): branchName is string =>
    branchName in cache.branches;

  const assertBranch: (branchName: string) => asserts branchName is string = (
    branchName
  ) => {
    if (!branchExists(branchName)) {
      throw new NoBranchError(branchName);
    }
  };

  const getCurrentBranchOrThrow = () => {
    if (!cache.currentBranch) {
      throw new DetachedError();
    }
    assertBranch(cache.currentBranch);
    return cache.currentBranch;
  };

  const assertBranchIsValidOrTrunkAndGetMeta = (branchName: string) => {
    assertBranch(branchName);
    const meta = cache.branches[branchName];
    assertCachedMetaIsValidOrTrunk(branchName, meta);
    return meta;
  };

  const assertBranchIsValidAndNotTrunkAndGetMeta = (branchName: string) => {
    assertBranch(branchName);
    const meta = cache.branches[branchName];
    assertCachedMetaIsValidAndNotTrunk(branchName, meta);
    return meta;
  };

  const isDescendantOf = (branchName: string, parentBranchName: string) => {
    assertBranch(branchName);
    assertBranch(parentBranchName);
    return (
      branchName !== parentBranchName &&
      git.getMergeBase(branchName, parentBranchName) ===
        cache.branches[parentBranchName].branchRevision
    );
  };

  const isBranchFrozen = (branchName: string): boolean =>
    branchName !== trunkName && readMetadataRef(branchName).frozen === true;

  const isBranchFixed = (branchName: string): boolean => {
    const cachedMeta = cache.branches[branchName];
    if (cachedMeta?.validationResult === 'TRUNK') {
      return true;
    }
    if (cachedMeta?.validationResult !== 'VALID') {
      return false;
    }
    splog.debug(`${branchName} fixed?`);
    splog.debug(`${cachedMeta.parentBranchRevision}`);
    splog.debug(
      `${cache.branches[cachedMeta.parentBranchName].branchRevision}`
    );
    return (
      cachedMeta.parentBranchRevision ===
      cache.branches[cachedMeta.parentBranchName].branchRevision
    );
  };

  const getChildren = (branchName: string) =>
    cache.branches[branchName].children.filter(
      (childBranchName) =>
        cache.branches[childBranchName]?.validationResult === 'VALID'
    );

  const getRecursiveChildren = (branchName: string): string[] =>
    getChildren(branchName).flatMap((child) => [
      child,
      ...getRecursiveChildren(child),
    ]);

  const removeChild = (parentBranchName: string, childBranchName: string) => {
    assertBranch(parentBranchName);
    const parentCachedChildren = cache.branches[parentBranchName].children;
    const index = parentCachedChildren.indexOf(childBranchName);
    if (index > -1) {
      parentCachedChildren.splice(index, 1);
    }
  };

  const validateNewParent = (branchName: string, parentBranchName: string) => {
    assertBranchNotPendingReconciliation(branchName);
    assertBranchNotPendingReconciliation(parentBranchName);
    if (branchName === parentBranchName) {
      throw new PreconditionsFailedError(
        `Cannot set parent of ${chalk.yellow(branchName)} to itself!`
      );
    }
    if (
      branchName in cache.branches &&
      getRecursiveChildren(branchName).includes(parentBranchName)
    ) {
      throw new PreconditionsFailedError(
        `Cannot set parent of ${chalk.yellow(branchName)} to ${chalk.yellow(
          parentBranchName
        )}!`
      );
    }
  };

  const setParent = (
    branchName: string,
    parentBranchName: string,
    participants?: readonly string[]
  ) => {
    validateNewParent(branchName, parentBranchName);
    const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);

    const oldParentBranchName = cachedMeta.parentBranchName;
    if (oldParentBranchName === parentBranchName) {
      return;
    }

    assertBranchIsValidOrTrunkAndGetMeta(parentBranchName);
    return updateMeta(
      branchName,
      { ...cachedMeta, parentBranchName },
      participants
    );
  };

  const getParent = (branchName: string) => {
    const meta = cache.branches[branchName];
    return meta?.validationResult === 'BAD_PARENT_NAME' ||
      meta?.validationResult === 'TRUNK'
      ? undefined
      : meta?.parentBranchName;
  };

  const getRecursiveParentsExcludingTrunk = (branchName: string): string[] => {
    const parent = getParent(branchName);
    return parent && parent !== trunkName
      ? [...getRecursiveParentsExcludingTrunk(parent), parent]
      : [];
  };

  const checkoutBranch = (
    branchName: string,
    opts?: { preserveIgnored?: boolean }
  ) => {
    if (cache.currentBranch === branchName) {
      return;
    }
    assertBranch(branchName);
    git.switchBranch(branchName, opts);
    cache.currentBranch = branchName;
  };

  // Any writes should go through this function, which:
  // Validates the new metadata
  // Updates children of the old+new parent
  // Writes to disk
  // Revalidates 'INVALID_PARENT' children
  const updateMeta = (
    branchName: string,
    newCachedMeta: TValidCachedMetaExceptTrunk,
    participants?: readonly string[]
  ) => {
    // Ordinary writers must retain status published by a hook or another process.
    newCachedMeta = {
      ...newCachedMeta,
      frozen: readMetadataRef(branchName).frozen ?? newCachedMeta.frozen,
    };
    // Get current meta and ensure this branch isn't trunk.
    const oldCachedMeta = cache.branches[branchName] ?? {
      validationResult: 'BAD_PARENT_NAME',
      branchRevision: git.getShaOrThrow(branchName),
      children: [],
    };
    assertCachedMetaIsNotTrunk(oldCachedMeta);

    // Get new cached meta and handle updating children
    cache.branches[branchName] = newCachedMeta;
    const oldParentBranchName =
      oldCachedMeta.validationResult === 'BAD_PARENT_NAME'
        ? undefined
        : oldCachedMeta.parentBranchName;
    const newParentBranchName = newCachedMeta.parentBranchName;
    assertBranch(newParentBranchName);

    if (oldParentBranchName !== newParentBranchName) {
      if (oldParentBranchName && oldParentBranchName in cache.branches) {
        removeChild(oldParentBranchName, branchName);
      }
    }

    if (!cache.branches[newParentBranchName].children.includes(branchName)) {
      cache.branches[newParentBranchName].children.push(branchName);
    }

    const metadata = {
      ...readMetadataRef(branchName),
      parentBranchName: newCachedMeta.parentBranchName,
      parentBranchRevision: newCachedMeta.parentBranchRevision,
      prInfo: newCachedMeta.prInfo,
      frozen: newCachedMeta.frozen,
    };
    let publishedMetadata = '';
    const publish = (prefix: readonly string[]): void => {
      publishedMetadata = writeMetadataRef(branchName, metadata, { prefix });
    };
    if (participants?.length)
      withFrozenCommitGuard(branchName, publish, {
        participants,
        allRefs: true,
      });
    else publish([]);

    splog.debug(
      `Updated cached meta for branch ${branchName}:\n${cuteString(
        newCachedMeta
      )}`
    );

    // Any 'INVALID_PARENT' children can be revalidated
    if (oldCachedMeta.validationResult !== 'VALID') {
      revalidateChildren(newCachedMeta.children);
    }
    return publishedMetadata;
  };

  const revalidateChildren = (children: string[]) => {
    children.forEach((childBranchName) => {
      assertBranch(childBranchName);
      const childCachedMeta = cache.branches[childBranchName];
      if (childCachedMeta.validationResult !== 'INVALID_PARENT') {
        return;
      }

      const result = validateOrFixParentBranchRevision(
        {
          branchName: childBranchName,
          ...childCachedMeta,
          parentBranchCurrentRevision:
            cache.branches[childCachedMeta.parentBranchName].branchRevision,
        },
        splog
      );
      cache.branches[childBranchName] = { ...childCachedMeta, ...result };
      // fix children recursively
      revalidateChildren(childCachedMeta.children);
    });
  };

  const deleteAllBranchData = (
    branchName: string,
    participants?: readonly string[],
    opts: {
      readonly frozenGuardBranch?: string;
      readonly onHeadDeleted?: () => void;
    } = {}
  ) => {
    const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);

    removeChild(cachedMeta.parentBranchName, branchName);
    delete cache.branches[branchName];
    try {
      git.deleteBranch(
        branchName,
        participants?.length ? opts.frozenGuardBranch ?? branchName : undefined,
        { participants, onDeleted: opts.onHeadDeleted }
      );
      for (const name of participants ?? []) assertBranchEditable(name);
      deleteMetadataRef(branchName);
    } catch (error) {
      splog.warn(
        `Deletion of ${branchName} stopped; completed checkout and parent metadata changes are retained.`
      );
      throw error;
    }
  };

  const handleSuccessfulRebase = (
    branchName: string,
    parentBranchRevision: string,
    options?: {
      participants?: readonly string[];
      verifyPublication?: boolean;
      reconciledParent?: string;
    }
  ) => {
    const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);

    const branchRevision = git.getShaOrThrow(`refs/heads/${branchName}`);
    let publishedMetadata = '';
    const assertPublication = (): void => {
      if (options?.verifyPublication)
        assertGetPublication(
          { branchName, head: branchRevision, metadata: publishedMetadata },
          git
        );
    };
    try {
      if (options?.reconciledParent) assertBranchNotFrozen(branchName);
      else assertBranchEditable(branchName);
      publishedMetadata = updateMeta(
        branchName,
        {
          ...cachedMeta,
          ...(options?.reconciledParent
            ? { parentBranchName: options.reconciledParent }
            : {}),
          branchRevision,
          parentBranchRevision,
        },
        options?.participants
      );
      assertPublication();
    } catch (error) {
      throw new RebaseMetadataError(branchName, error);
    }

    if (cache.currentBranch && cache.currentBranch in cache.branches) {
      try {
        git.switchBranch(cache.currentBranch, { preserveIgnored: true });
      } catch (error) {
        throw new RebaseCheckoutError(branchName, {
          returnBranch: cache.currentBranch,
          checkout: git.getCurrentBranchName(),
          cause: error,
        });
      }
    }
    try {
      assertPublication();
    } catch (error) {
      throw new RebaseMetadataError(branchName, error);
    }
    return { head: branchRevision, metadata: publishedMetadata };
  };

  return {
    get debug() {
      return cuteString(cache);
    },
    persist(discardChangedCache = false) {
      if (originalBranchState === JSON.stringify(cache.branches)) return;
      // Failed commands retain durable progress, never an unpublished cache fact.
      if (!canPersistCache || discardChangedCache)
        cacheLoader.clearPersistedCache();
      else cacheLoader.persistCache(trunkName, cache.branches);
    },
    clear() {
      cacheLoader.clearPersistedCache();
    },
    reset(newTrunkName?: string) {
      trunkName = newTrunkName ?? trunkName;
      Object.keys(getMetadataRefList()).forEach((branchName) =>
        deleteMetadataRef(branchName)
      );
      cache.branches = cacheLoader.loadCachedBranches(trunkName);
    },
    rebuild(newTrunkName?: string) {
      trunkName = newTrunkName ?? trunkName;
      cache.branches = cacheLoader.loadCachedBranches(trunkName);
    },
    get trunk() {
      return assertTrunk();
    },
    isTrunk: (branchName: string) => branchName === trunkName,
    branchExists,
    get allBranchNames() {
      return Object.keys(cache.branches);
    },
    isBranchTracked: (branchName: string) => {
      assertBranch(branchName);
      return cache.branches[branchName].validationResult === 'VALID';
    },
    isDescendantOf: isDescendantOf,
    isBranchFrozen,
    assertBranchEditable,
    setBranchesFrozen: (branchNames: readonly string[], frozen: boolean) => {
      for (const branch of branchNames)
        assertBranchIsValidAndNotTrunkAndGetMeta(branch);
      writeFrozenMetadata(branchNames, frozen);
      for (const branch of branchNames)
        cache.branches[branch] = { ...cache.branches[branch], frozen };
    },
    trackBranch: (branchName: string, parentBranchName: string) => {
      validateNewParent(branchName, parentBranchName);
      assertBranch(branchName);
      assertBranchIsValidOrTrunkAndGetMeta(parentBranchName);

      updateMeta(branchName, {
        ...cache.branches[branchName],
        validationResult: 'VALID',
        parentBranchName,
        // This is parentMeta.branchRevision unless parent is trunk
        parentBranchRevision: git.getMergeBase(branchName, parentBranchName),
      });
      return 'TRACKED';
    },
    untrackBranch: (branchName: string) => {
      assertBranchNotPendingReconciliation(branchName);
      const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);
      deleteMetadataRef(branchName);
      cache.branches[branchName] = {
        ...cachedMeta,
        validationResult: 'BAD_PARENT_NAME',
        frozen: undefined,
      };

      // We have to fix validation state for any recursive children
      const childrenToUntrack = cachedMeta.children.slice();
      while (childrenToUntrack.length) {
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        const childBranchName = childrenToUntrack.pop()!;
        const childCachedMeta = cache.branches[childBranchName];
        assertCachedMetaIsNotTrunk(childCachedMeta);
        if (childCachedMeta.validationResult !== 'BAD_PARENT_NAME') {
          cache.branches[childBranchName] = {
            ...childCachedMeta,
            validationResult: 'INVALID_PARENT',
          };
        }
        childrenToUntrack.push(...childCachedMeta.children);
      }
    },
    get currentBranch() {
      return cache.currentBranch;
    },
    get currentBranchPrecondition(): string {
      const branchName = getCurrentBranchOrThrow();
      assertBranchIsValidOrTrunkAndGetMeta(branchName);
      return branchName;
    },
    rebaseInProgress: git.rebaseInProgress,
    detectStagedChanges: git.detectStagedChanges,
    findRemoteBranch: () => git.findRemoteBranch(remote),
    getUnmergedFiles: git.getUnmergedFiles,
    getRebaseHead: git.getRebaseHead,
    getUnstagedChanges: git.getUnstagedChanges,
    getStatus: git.getStatus,
    logLong: () => splog.page(git.logLong(), { trailingNewline: false }),
    showCommits: (
      branchName: string,
      patch: boolean,
      shouldShowStat?: boolean
    ) => {
      const meta = assertBranchIsValidOrTrunkAndGetMeta(branchName);
      return git.showCommits(
        meta.validationResult === 'TRUNK'
          ? `${meta.branchRevision}~`
          : meta.parentBranchRevision,
        meta.branchRevision,
        { shouldShowPatch: patch, shouldShowStat }
      );
    },
    getChangedFiles: (branchName: string) => {
      const meta = cache.branches[branchName];
      return git.getFilesChanged(
        !meta || meta.validationResult !== 'VALID'
          ? `${branchName}~`
          : meta.parentBranchRevision,
        branchName
      );
    },
    getFileContents: git.getFileContents,
    restoreFile: git.restoreFile,
    showDiff: (branchName: string, shouldShowStat?: boolean) => {
      const meta = assertBranchIsValidOrTrunkAndGetMeta(branchName);
      return git.showDiff(
        meta.validationResult === 'TRUNK'
          ? `${meta.branchRevision}~`
          : meta.parentBranchRevision,
        meta.branchRevision,
        shouldShowStat
      );
    },
    getDiff: git.getDiff,
    getStackDiff: (branchName: string) => {
      const meta = assertBranchIsValidOrTrunkAndGetMeta(branchName);
      return git.getDiff(
        meta.validationResult === 'TRUNK'
          ? `${branchName}~`
          : meta.parentBranchRevision,
        branchName
      );
    },
    getParentOrPrev: (branchName: string) => {
      const meta = assertBranchIsValidOrTrunkAndGetMeta(branchName);
      return meta.validationResult === 'TRUNK'
        ? `${branchName}~`
        : meta.parentBranchRevision;
    },
    getRevision: (branchName: string) => {
      assertBranch(branchName);
      const meta = cache.branches[branchName];
      return meta.branchRevision;
    },
    getBaseRevision: (branchName: string) =>
      assertBranchIsValidAndNotTrunkAndGetMeta(branchName).parentBranchRevision,
    getAllCommits: (branchName: string, format: TCommitFormat) => {
      const meta = assertBranchIsValidOrTrunkAndGetMeta(branchName);

      return git.getCommitRange(
        // for trunk, commit range is just one commit
        meta.validationResult === 'TRUNK'
          ? undefined
          : meta.parentBranchRevision,
        meta.branchRevision,
        format
      );
    },
    getCommitDate: git.getCommitDate,
    getCommitAuthor: git.getCommitAuthor,
    getPrInfo: (branchName: string, opts) => {
      if (!opts?.persisted && previewedPrInfo?.has(branchName))
        return previewedPrInfo.get(branchName);
      const meta = cache.branches[branchName];
      return meta?.validationResult === 'TRUNK' ? undefined : meta?.prInfo;
    },
    upsertPrInfo: (branchName: string, prInfo: Partial<TBranchPRInfo>) => {
      const meta = cache.branches[branchName];
      if (meta?.validationResult !== 'VALID') {
        return;
      }
      if (previewedPrInfo) {
        previewedPrInfo.set(branchName, {
          ...(previewedPrInfo.get(branchName) ?? meta.prInfo),
          ...prInfo,
        });
        return;
      }
      return updateMeta(branchName, {
        ...meta,
        frozen: readMetadataRef(branchName).frozen,
        prInfo: { ...meta.prInfo, ...prInfo },
      });
    },
    clearPrInfo: (branchName: string) => {
      const meta = cache.branches[branchName];
      if (meta?.validationResult !== 'VALID') {
        return;
      }
      if (previewedPrInfo) {
        previewedPrInfo.set(branchName, {});
        return;
      }
      updateMeta(branchName, {
        ...meta,
        prInfo: {},
      });
    },
    getChildren,
    getChildrenPrecondition: (branchName: string) => {
      const meta = assertBranchIsValidOrTrunkAndGetMeta(branchName);
      // Unlike traversal, relation inspection must not return a partial list.
      for (const child of meta.children)
        assertBranchIsValidAndNotTrunkAndGetMeta(child);
      return [...meta.children];
    },
    setParent,
    getParent,
    getParentPrecondition: (branchName: string) =>
      assertBranchIsValidAndNotTrunkAndGetMeta(branchName).parentBranchName,
    getRelativeStack: (branchName: string, scope: TScopeSpec) => {
      assertBranchIsValidOrTrunkAndGetMeta(branchName);
      // Only includes trunk if branchName is trunk
      return [
        ...(scope.recursiveParents
          ? getRecursiveParentsExcludingTrunk(branchName)
          : []),
        ...(scope.currentBranch ? [branchName] : []),
        ...(scope.recursiveChildren ? getRecursiveChildren(branchName) : []),
      ];
    },
    checkoutNewBranch: (branchName: string, explicitParent?: string) => {
      const parentBranchName = explicitParent ?? getCurrentBranchOrThrow();
      const parentCachedMeta =
        assertBranchIsValidOrTrunkAndGetMeta(parentBranchName);
      validateNewParent(branchName, parentBranchName);
      git.switchBranch(branchName, {
        new: true,
        startPoint: `refs/heads/${parentBranchName}`,
        preserveIgnored: explicitParent !== undefined,
      });
      updateMeta(branchName, {
        validationResult: 'VALID',
        parentBranchName,
        parentBranchRevision: parentCachedMeta.branchRevision,
        branchRevision: parentCachedMeta.branchRevision,
        children: [],
      });
      cache.currentBranch = branchName;
    },
    checkoutBranch,
    checkoutDetached: (revision) => {
      git.switchBranch(revision, { detach: true, preserveIgnored: true });
      cache.currentBranch = undefined;
    },
    renameCurrentBranch: (branchName: string) => {
      const currentBranchName = getCurrentBranchOrThrow();
      if (branchName === currentBranchName) {
        return;
      }
      const cachedMeta =
        assertBranchIsValidAndNotTrunkAndGetMeta(currentBranchName);

      git.moveBranch(branchName);
      try {
        updateMeta(branchName, {
          ...cachedMeta,
          frozen: readMetadataRef(currentBranchName).frozen,
        });

        [...cachedMeta.children].forEach((childBranchName) =>
          setParent(childBranchName, branchName)
        );

        removeChild(cachedMeta.parentBranchName, currentBranchName);
        delete cache.branches[currentBranchName];
        deleteMetadataRef(currentBranchName);
      } catch (error) {
        throw new PreconditionsFailedError(
          `Renamed ${currentBranchName} to ${branchName}, but metadata update failed. ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }

      cache.currentBranch = branchName;
    },
    foldStack: (chain, survivor, opts = {}) => {
      const roots = opts.roots ?? [];
      const participants = opts.participants ?? chain;
      const first = chain[0];
      const last = chain[chain.length - 1];
      if (!first || !last || !chain.includes(survivor)) {
        throw new PreconditionsFailedError('Invalid fold chain.');
      }
      const bottom = assertBranchIsValidAndNotTrunkAndGetMeta(first);
      const saved = chain.map((name) => ({
        name,
        revision: assertBranchIsValidAndNotTrunkAndGetMeta(name).branchRevision,
      }));
      const tip = assertBranchIsValidAndNotTrunkAndGetMeta(last).branchRevision;
      const departure = getCurrentBranchOrThrow();
      const quote = (name: string) => `'${name.replace(/'/g, "'\\''")}'`;
      const offChain: { name: string; from: string; parent: string }[] = [];
      const saveSubtree = (name: string, parent: string): void => {
        offChain.push({
          name,
          parent,
          from: assertBranchIsValidAndNotTrunkAndGetMeta(name)
            .parentBranchRevision,
        });
        for (const child of getChildren(name)) saveSubtree(child, name);
      };
      roots.forEach((name) => saveSubtree(name, survivor));
      let published = false;
      let trackingComplete = false;
      try {
        // A detached checkout prepares the real index/tree before any names go.
        git.switchBranch(tip, { detach: true, preserveIgnored: true });
        cache.currentBranch = undefined;
        for (const name of participants) assertBranchEditable(name);
        publishFoldStackRefs(saved, survivor, { tip, participants });
        published = true;
        for (const name of participants) assertBranchEditable(name);
        const meta = assertBranchIsValidAndNotTrunkAndGetMeta(survivor);
        const next = {
          ...meta,
          branchRevision: tip,
          parentBranchName: bottom.parentBranchName,
          parentBranchRevision: bottom.parentBranchRevision,
          children: meta.children.filter((name) => !chain.includes(name)),
        };
        // Tracking is published only after the selected Git refs are confirmed.
        withFrozenCommitGuard(
          survivor,
          (prefix) => {
            writeMetadataRef(survivor, next, { prefix });
          },
          { participants, allRefs: true }
        );
        cache.branches[survivor] = next;
        for (const root of roots) setParent(root, survivor, participants);
        for (const name of [...chain]
          .reverse()
          .filter((name) => name !== survivor)) {
          const old = cache.branches[name];
          if (old.validationResult === 'VALID')
            removeChild(old.parentBranchName, name);
          delete cache.branches[name];
          deleteMetadataRef(name);
        }
        const trunk = cache.branches[bottom.parentBranchName];
        if (!trunk.children.includes(survivor)) trunk.children.push(survivor);
        trackingComplete = true;
        git.switchBranch(survivor, { preserveIgnored: true });
        cache.currentBranch = survivor;
      } catch (error) {
        if (!published) {
          try {
            git.switchBranch(departure, { preserveIgnored: true });
          } catch {
            /* Report the actual checkout below if recovery also failed. */
          }
        }
        cache.currentBranch = git.getCurrentBranchName();
        // Do not persist a partly updated cache or run mutating repair in this error path.
        canPersistCache = false;
        const progress = published
          ? `Selected refs were folded into ${survivor}; selected names are already removed. Tracking or the final checkout did not finish. Inspect with an info; if needed run an track ${quote(
              survivor
            )} --parent ${quote(bottom.parentBranchName)}.`
          : 'Selected refs were not published; all original selected names remain.';
        const recovery =
          published && offChain.length > 0 && trackingComplete
            ? ` Off-chain replay has not started. After preserving blocking local work and resolving the Git/hook error, run these surviving branches in order (resolve and an continue any new conflict before the next command):\n${offChain
                .map(({ name }) => `an restack --branch ${quote(name)} --only`)
                .join('\n')}\nan checkout ${quote(survivor)}`
            : published && offChain.length > 0
            ? ` Off-chain replay has not started. After moving blocking local work aside and resolving the Git/hook error, repair the survivor tracking first, then replay these frozen own ranges in order. Resolve and stage any conflict and use git rebase --continue before the next command:\nan track ${quote(
                survivor
              )} --parent ${quote(bottom.parentBranchName)}\n${offChain
                .map(
                  ({ name, from, parent }) =>
                    `git rebase --onto ${quote(parent)} ${quote(from)} ${quote(
                      name
                    )}\nan track ${quote(name)} --parent ${quote(parent)}`
                )
                .join('\n')}\nan checkout ${quote(survivor)}`
            : '';
        throw new PreconditionsFailedError(
          `Stack fold failed. ${progress} Current checkout: ${
            cache.currentBranch ?? 'detached HEAD'
          }. Move obstructing local work aside and resolve the reported Git/hook error before recovery with an checkout ${quote(
            published ? survivor : departure
          )}. ${
            error instanceof Error ? error.message : String(error)
          }${recovery}`
        );
      }
    },
    foldCurrentBranch: (keep: boolean, participants) => {
      const currentBranchName = getCurrentBranchOrThrow();
      const cachedMeta =
        assertBranchIsValidAndNotTrunkAndGetMeta(currentBranchName);

      const parentBranchName = cachedMeta.parentBranchName;
      const parentCachedMeta =
        assertBranchIsValidAndNotTrunkAndGetMeta(parentBranchName);

      if (keep) {
        updateMeta(
          currentBranchName,
          {
            ...cachedMeta,
            parentBranchName: parentCachedMeta.parentBranchName,
            parentBranchRevision: parentCachedMeta.parentBranchRevision,
          },
          participants
        );
        parentCachedMeta.children
          .filter((childBranchName) => childBranchName !== currentBranchName)
          .forEach((childBranchName) =>
            setParent(childBranchName, currentBranchName, participants)
          );
        deleteAllBranchData(parentBranchName, participants);
      } else {
        git.forceCheckoutNewBranch(
          parentBranchName,
          cachedMeta.branchRevision,
          { participants }
        );
        for (const name of participants ?? []) assertBranchEditable(name);
        updateMeta(
          parentBranchName,
          {
            ...parentCachedMeta,
            branchRevision: cachedMeta.branchRevision,
          },
          participants
        );
        [...cachedMeta.children].forEach((childBranchName) =>
          setParent(childBranchName, parentBranchName, participants)
        );
        checkoutBranch(cachedMeta.parentBranchName);
        deleteAllBranchData(currentBranchName, participants);
      }
    },
    deleteLandedLeaf: (branch, expected) => {
      const meta = assertBranchIsValidAndNotTrunkAndGetMeta(branch);
      assertBranchEditable(branch);
      if (meta.children.length)
        throw new PreconditionsFailedError(
          'Landed leaf gained descendants; preview again.'
        );
      cache.currentBranch = git.getCurrentBranchName();
      if (branch === cache.currentBranch)
        checkoutBranch(meta.parentBranchName, { preserveIgnored: true });
      if (git.getCurrentBranchName() === branch)
        throw new PreconditionsFailedError(
          'Checkout changed before landed branch deletion.'
        );
      deleteLandedLeafRefs(branch, expected);
      removeChild(meta.parentBranchName, branch);
      delete cache.branches[branch];
    },
    deleteBranch: (
      branchName: string,
      beforeDelete?: () => void,
      options?:
        | readonly string[]
        | {
            readonly participants: readonly string[];
            readonly onHeadDeleted: () => void;
          }
    ) => {
      const participants =
        options && 'participants' in options ? options.participants : options;
      const onHeadDeleted =
        options && 'onHeadDeleted' in options
          ? options.onHeadDeleted
          : undefined;
      const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);

      // Bounded sync cleanup follows physical checkout after remote application.
      if (options && 'onHeadDeleted' in options)
        cache.currentBranch = git.getCurrentBranchName();
      if (branchName === cache.currentBranch) {
        checkoutBranch(cachedMeta.parentBranchName, { preserveIgnored: true });
      }

      beforeDelete?.();
      for (const childBranchName of [...cachedMeta.children]) {
        beforeDelete?.();
        setParent(childBranchName, cachedMeta.parentBranchName, participants);
      }
      beforeDelete?.();
      deleteAllBranchData(branchName, participants, {
        frozenGuardBranch: participants?.[0],
        onHeadDeleted,
      });
    },
    commit: (opts: TCommitOpts) => {
      const branchName = getCurrentBranchOrThrow();
      const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);
      assertBranchEditable(branchName);
      git.commit({ ...opts, noVerify, quiet, frozenGuardBranch: branchName });
      cache.branches[branchName] = {
        ...cachedMeta,
        branchRevision: git.getShaOrThrow(branchName),
      };
    },
    squashCurrentBranch: (opts: Pick<TCommitOpts, 'message' | 'noEdit'>) => {
      const branchName = getCurrentBranchOrThrow();
      assertBranchEditable(branchName);
      const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);
      git.softReset(
        git
          .getCommitRange(
            cachedMeta.parentBranchRevision,
            cachedMeta.branchRevision,
            'SHA'
          )
          .reverse()[0],
        branchName
      );
      assertBranchEditable(branchName);
      try {
        git.commit({
          ...opts,
          amend: true,
          noVerify,
          quiet,
          frozenGuardBranch: branchName,
        });
      } catch (e) {
        if (readMetadataRef(branchName).frozen === true) throw e;
        try {
          git.softReset(cachedMeta.branchRevision);
        } catch {
          // pass
        }
        throw e;
      }
      cache.branches[branchName] = {
        ...cachedMeta,
        branchRevision: git.getShaOrThrow(branchName),
      };
    },
    addAll: git.addAll,
    detach() {
      const branchName = getCurrentBranchOrThrow();
      assertBranchEditable(branchName);
      const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);
      git.switchBranch(cachedMeta.branchRevision, {
        detach: true,
        frozenGuardBranch: branchName,
      });
    },
    unbranch() {
      const branchName = getCurrentBranchOrThrow();
      assertBranchEditable(branchName);
      const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);
      git.switchBranch(cachedMeta.branchRevision, {
        detach: true,
        frozenGuardBranch: branchName,
      });
      const parentBranchName = cachedMeta.parentBranchName;
      assertBranchEditable(branchName);
      git.deleteBranch(branchName, branchName);
      assertBranchEditable(branchName);
      removeChild(cachedMeta.parentBranchName, branchName);
      delete cache.branches[branchName];
      deleteMetadataRef(branchName);
      git.mixedReset(parentBranchName);
      git.switchBranch(parentBranchName);
    },
    detachAndResetBranchChanges() {
      const branchName = getCurrentBranchOrThrow();
      assertBranchEditable(branchName);
      const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);
      git.switchBranch(cachedMeta.branchRevision, {
        detach: true,
        frozenGuardBranch: branchName,
      });
      assertBranchEditable(branchName);
      git.trackedReset(cachedMeta.parentBranchRevision, branchName);
    },
    applySplitToCommits({
      branchToSplit,
      branchNames,
      branchPoints,
    }: {
      branchToSplit: string;
      branchNames: string[];
      branchPoints: number[];
    }) {
      assertBranchEditable(branchToSplit);
      if (branchNames.length !== branchPoints.length) {
        splog.debug(branchNames.toString());
        splog.debug(branchPoints.toString());
        throw new PreconditionsFailedError(`Invalid number of branch names.`);
      }
      const cachedMeta =
        assertBranchIsValidAndNotTrunkAndGetMeta(branchToSplit);

      const children = cachedMeta.children;

      // we reverse the branch points because they are referencing
      // commits from newest to oldest, but we name branches from
      // oldest to newest (parent to child)
      const reversedBranchPoints = branchPoints.slice().reverse();
      // keep track of the last branch's name + SHA for metadata
      const lastBranch = {
        name: cachedMeta.parentBranchName,
        revision: cachedMeta.parentBranchRevision,
      };
      branchNames.forEach((branchName, idx) => {
        assertBranchEditable(branchToSplit);
        const branchRevision = git.getShaOrThrow(
          `@~${reversedBranchPoints[idx]}`
        );
        git.forceCreateBranch(branchName, branchRevision, branchToSplit);
        assertBranchEditable(branchToSplit);
        updateMeta(branchName, {
          validationResult: 'VALID',
          branchRevision,
          parentBranchName: lastBranch.name,
          parentBranchRevision: lastBranch.revision,
          children: [],
          prInfo: branchName === branchToSplit ? cachedMeta.prInfo : undefined,
        });
        lastBranch.name = branchName;
        lastBranch.revision = branchRevision;
      });
      assertBranchEditable(branchToSplit);
      if (lastBranch.name !== branchToSplit) {
        children.forEach((childBranchName) => {
          assertBranchEditable(branchToSplit);
          setParent(childBranchName, lastBranch.name);
        });
      }
      if (!branchNames.includes(branchToSplit)) {
        assertBranchEditable(branchToSplit);
        git.deleteBranch(branchToSplit, branchToSplit);
        assertBranchEditable(branchToSplit);
        removeChild(cachedMeta.parentBranchName, branchToSplit);
        delete cache.branches[branchToSplit];
        deleteMetadataRef(branchToSplit);
      }
      cache.currentBranch = lastBranch.name;
      git.switchBranch(lastBranch.name);
    },
    applyFileSplit: (plan) => {
      const source = assertBranchIsValidAndNotTrunkAndGetMeta(plan.source);
      try {
        publishFileSplitRefs(plan);
        removeChild(plan.parent, plan.source);
        cache.branches[plan.parent].children.push(plan.generatedName);
        cache.branches[plan.generatedName] = {
          validationResult: 'VALID',
          branchRevision: plan.selectedRevision,
          parentBranchName: plan.parent,
          parentBranchRevision: plan.parentRevision,
          children: [plan.source],
        };
        cache.branches[plan.source] = {
          ...source,
          ...readMetadataRef(plan.source),
          branchRevision: plan.remainderRevision,
          parentBranchName: plan.generatedName,
          parentBranchRevision: plan.selectedRevision,
        };
      } catch (error) {
        canPersistCache = false;
        throw new PreconditionsFailedError(
          `File split extraction publication failed. Inspect actual branch refs and tracking before further changes. ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    },
    forceCheckoutBranch: (branchToSplit: string) => {
      git.switchBranch(branchToSplit, { force: true });
    },
    restackBranch: (branchName: string, participants, preserveOtherRefs) => {
      const previousMetadata = git.getSha(`refs/branch-metadata/${branchName}`);
      const cachedMeta = assertBranchIsValidOrTrunkAndGetMeta(branchName);
      if (isBranchFixed(branchName)) {
        return { result: 'REBASE_UNNEEDED' };
      }
      assertCachedMetaIsNotTrunk(cachedMeta);
      assertBranch(cachedMeta.parentBranchName);
      const newBase =
        cache.branches[cachedMeta.parentBranchName].branchRevision;

      if (
        git.rebase({
          branchName,
          // The validated local parent wins over a same-named tag.
          onto: newBase,
          from: cachedMeta.parentBranchRevision,
          restackCommitterDateIsAuthorDate,
          participants,
          preserveOtherRefs,
        }) === 'REBASE_CONFLICT'
      ) {
        return {
          result: 'REBASE_CONFLICT',
          rebasedBranchBase: newBase,
        };
      }
      if (preserveOtherRefs)
        assertFetchedMetadata(branchName, previousMetadata, git);
      handleSuccessfulRebase(branchName, newBase, {
        participants,
        verifyPublication: preserveOtherRefs,
      });
      return { result: 'REBASE_DONE' };
    },
    applySyncReplacement: ({ branch, head, publishedHead, metadata }) => {
      assertBranchNotFrozen(branch);
      assertBranchesAvailableInWorktrees([branch]);
      assertFetchedMetadata(branch, metadata, git);
      if (git.getShaOrThrow(`refs/heads/${branch}`) !== head)
        throw new PreconditionsFailedError(
          `${branch} changed before replacing it with the GitHub version.`
        );
      const current = git.getCurrentBranchName();
      withFrozenCommitGuard(
        branch,
        (prefix) =>
          runGitCommand({
            args: [
              ...prefix,
              ...(current === branch
                ? ['reset', '--keep', publishedHead]
                : ['update-ref', `refs/heads/${branch}`, publishedHead, head]),
            ],
            onError: 'throw',
            resource: 'applySyncReplacement',
          }),
        { participants: [branch], allRefs: true }
      );
      if (
        git.getCurrentBranchName() !== current ||
        git.getShaOrThrow(`refs/heads/${branch}`) !== publishedHead
      )
        throw new PreconditionsFailedError(
          `${branch} or the checkout changed during replacement. Inspect reached work.`
        );
      assertFetchedMetadata(branch, metadata, git);
    },
    reconcileSyncBranch: (plan, resume) => {
      const { branch, onto, from, metadata } = plan;
      assertBranchNotFrozen(branch);
      assertFetchedMetadata(branch, metadata, git);
      const result = resume
        ? git.rebaseContinue(branch, [branch], true)
        : git.rebase({
            branchName: branch,
            onto,
            from,
            restackCommitterDateIsAuthorDate,
            participants: [branch],
            preserveOtherRefs: true,
            preserveCommits: true,
          });
      if (result === 'REBASE_CONFLICT') return { result };
      if (git.getCurrentBranchName() !== branch)
        throw new PreconditionsFailedError(
          `Physical checkout changed after reconciling ${branch}. Inspect reached work.`
        );
      assertFetchedMetadata(branch, metadata, git);
      const publication = handleSuccessfulRebase(branch, onto, {
        participants: [branch],
        verifyPublication: true,
        reconciledParent: assertTrunk(),
      });
      return { result, ...publication };
    },
    rebaseInteractive: (branchName: string) => {
      assertBranchEditable(branchName);
      const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);

      if (
        git.rebaseInteractive({
          branchName,
          parentBranchRevision: cachedMeta.parentBranchRevision,
        }) === 'REBASE_CONFLICT'
      ) {
        return {
          result: 'REBASE_CONFLICT',
          rebasedBranchBase: cachedMeta.parentBranchRevision,
        };
      }

      assertBranchEditable(branchName);
      handleSuccessfulRebase(branchName, cachedMeta.parentBranchRevision);
      return { result: 'REBASE_DONE' };
    },
    continueRebase: (
      parentBranchRevision: string,
      participants,
      preserveOtherRefs
    ) => {
      const activeBranch = git.getRebaseHead();
      const previousMetadata = activeBranch
        ? git.getSha(`refs/branch-metadata/${activeBranch}`)
        : '';
      if (activeBranch) assertBranchEditable(activeBranch);
      const result = git.rebaseContinue(
        activeBranch,
        participants,
        preserveOtherRefs
      );
      if (result === 'REBASE_CONFLICT') {
        for (const name of participants ?? []) assertBranchEditable(name);
        if (activeBranch) assertBranchEditable(activeBranch);
        return { result };
      }
      const branchName = git.getCurrentBranchName();
      if (!branchName) {
        throw new PreconditionsFailedError(
          'Must be on a branch after a rebase.'
        );
      }
      assertBranchIsValidAndNotTrunkAndGetMeta(branchName);
      if (preserveOtherRefs && activeBranch) {
        if (branchName !== activeBranch)
          throw new PreconditionsFailedError(
            `Physical checkout changed after continuing ${activeBranch}. Inspect reached work.`
          );
        assertFetchedMetadata(branchName, previousMetadata, git);
      }
      handleSuccessfulRebase(branchName, parentBranchRevision, {
        participants,
        verifyPublication: preserveOtherRefs,
      });
      return { result, branchName };
    },
    abortRebase: () => {
      git.rebaseAbort();
    },
    isMergedIntoTrunk: (branchName: string) => {
      assertBranch(branchName);
      const trunkName = assertTrunk();
      return git.isMerged({ branchName, trunkName });
    },
    isBranchFixed,
    isBranchEmpty: (branchName: string) => {
      assertBranch(branchName);
      const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);
      return git.isDiffEmpty(branchName, cachedMeta.parentBranchRevision);
    },
    populateRemoteShas: async () => {
      await git.populateRemoteShas(remote);
    },
    branchMatchesRemote: (branchName: string) => {
      const cachedMeta = assertBranchIsValidOrTrunkAndGetMeta(branchName);
      const remoteParentRevision = git.getRemoteSha(branchName);
      return cachedMeta.branchRevision === remoteParentRevision;
    },
    pushBranch: (branchName: string, forcePush: boolean) => {
      assertBranchEditable(branchName);
      assertBranchIsValidAndNotTrunkAndGetMeta(branchName);
      git.pushBranch({ remote, branchName, noVerify, forcePush, quiet });
    },
    pullTrunk: () => {
      git.pruneRemote(remote);
      const currentBranchName = getCurrentBranchOrThrow();
      const trunkName = assertTrunk();
      const oldTrunkCachedMeta = cache.branches[trunkName];
      try {
        git.switchBranch(trunkName);
        const result = git.pullBranch(remote, trunkName);
        if (result === 'CONFLICT') {
          git.switchBranch(currentBranchName);
          return 'PULL_CONFLICT';
        }
        const newTrunkRevision = git.getShaOrThrow(trunkName);
        cache.branches[trunkName] = {
          ...oldTrunkCachedMeta,
          branchRevision: newTrunkRevision,
        };
        return oldTrunkCachedMeta.branchRevision === newTrunkRevision
          ? 'PULL_UNNEEDED'
          : 'PULL_DONE';
      } finally {
        git.switchBranch(currentBranchName);
      }
    },
    applyTrunkUpdate: ({ head, previousHead, sourceRef, reset = false }) => {
      const trunk = assertTrunk();
      const assertUnchanged = (): void => {
        assertBranchesAvailableInWorktrees([trunk]);
        if (
          git.getShaOrThrow(sourceRef) !== head ||
          git.getShaOrThrow(`refs/heads/${trunk}`) !== previousHead
        )
          throw new PreconditionsFailedError(
            `Trunk ${trunk} changed while getting the stack. Please retry.`
          );
      };
      const assertPhysicalTrunk = (expectedHead: string): void => {
        if (
          git.getCurrentBranchName() !== trunk ||
          git.getShaOrThrow('HEAD') !== expectedHead
        )
          throw new PreconditionsFailedError(
            `Physical checkout changed while advancing trunk ${trunk}. Actual checkout: ${
              git.getCurrentBranchName() ?? 'detached HEAD'
            }. Please inspect before retrying.`
          );
      };
      assertUnchanged();
      if (!reset && git.getMergeBase(previousHead, head) !== previousHead)
        throw new PreconditionsFailedError(
          `Cannot fast-forward trunk ${trunk}. Get never resets trunk.`
        );
      checkoutBranch(trunk, { preserveIgnored: true });
      assertUnchanged();
      assertPhysicalTrunk(previousHead);
      uncommittedTrackedChangesPrecondition();
      assertRestackFilesAvailable({
        branches: [],
        checkoutRevisions: [head],
        operation: 'get',
      });
      if (reset) git.hardReset(head);
      else git.fastForward(head);
      assertPhysicalTrunk(head);
      if (git.getShaOrThrow(`refs/heads/${trunk}`) !== head)
        throw new PreconditionsFailedError(
          `Trunk ${trunk} changed while getting the stack. Please retry.`
        );
      cache.branches[trunk] = {
        ...cache.branches[trunk],
        branchRevision: head,
      };
      git.setRemoteTracking({ remote, branchName: trunk, sha: head });
      assertPhysicalTrunk(head);
      if (git.getShaOrThrow(`refs/heads/${trunk}`) !== head)
        throw new PreconditionsFailedError(
          `Trunk ${trunk} changed while getting the stack. Please retry.`
        );
    },
    hardReset: git.hardReset,
    resetTrunkToRemote: () => {
      const currentBranchName = getCurrentBranchOrThrow();
      const trunkName = assertTrunk();
      const oldTrunkCachedMeta = cache.branches[trunkName];

      try {
        git.switchBranch(trunkName);
        const remoteTrunkRevision = git.getShaOrThrow(`${remote}/${trunkName}`);
        git.hardReset(remoteTrunkRevision);
        cache.branches[trunkName] = {
          ...oldTrunkCachedMeta,
          branchRevision: remoteTrunkRevision,
        };
      } finally {
        git.switchBranch(currentBranchName);
      }
    },
    clean: git.clean,
    fetchBranch: (branchName: string, parentBranchName: string) => {
      const parentMeta = assertBranchIsValidOrTrunkAndGetMeta(parentBranchName);
      if (parentMeta.validationResult === 'TRUNK') {
        // If this is a trunk-child, its base is its merge base with trunk.
        git.fetchBranch(remote, branchName);
        git.writeFetchBase(
          git.getMergeBase(git.readFetchHead(), parentMeta.branchRevision)
        );
      } else {
        // Otherwise, its base is the head of the previous fetch
        git.writeFetchBase(git.readFetchHead());
        git.fetchBranch(remote, branchName);
      }
    },
    branchMatchesFetched: (branchName: string, head) => {
      assertBranch(branchName);
      return git.getShaOrThrow(branchName) === (head ?? git.readFetchHead());
    },
    fastForwardBranchFromFetched: (branchName, parentBranchName, options) => {
      const prInfo = options?.prInfo;
      const previousMetadata = git.getSha(`refs/branch-metadata/${branchName}`);
      validateNewParent(branchName, parentBranchName);
      const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);
      const { head, base } = options?.source ?? {
        head: git.readFetchHead(),
        base: git.readFetchBase(),
      };
      if (git.getShaOrThrow(branchName) !== cachedMeta.branchRevision) {
        throw new PreconditionsFailedError(
          `${branchName} changed while getting the stack. Please retry.`
        );
      }
      if (
        git.getMergeBase(cachedMeta.branchRevision, head) !==
        cachedMeta.branchRevision
      ) {
        return false;
      }
      checkoutBranch(branchName, { preserveIgnored: true });
      assertFetchedCheckout(branchName, cachedMeta.branchRevision, git);
      assertFetchedMetadata(branchName, previousMetadata, git);
      git.fastForward(head);
      assertFetchedCheckout(branchName, head, git);
      assertFetchedMetadata(branchName, previousMetadata, git);
      if (git.getShaOrThrow(branchName) !== head) {
        throw new PreconditionsFailedError(
          `${branchName} changed while getting the stack. Please retry.`
        );
      }
      git.setRemoteTracking({ remote, branchName, sha: head });
      assertFetchedCheckout(branchName, head, git);
      assertFetchedMetadata(branchName, previousMetadata, git);
      const publishedMetadata = updateMeta(branchName, {
        ...cachedMeta,
        ...readMetadataRef(branchName),
        parentBranchName,
        parentBranchRevision: base,
        branchRevision: head,
        prInfo: prInfo
          ? {
              ...readMetadataRef(branchName).prInfo,
              ...prInfo,
              base: parentBranchName,
            }
          : readMetadataRef(branchName).prInfo,
      });
      if (options?.source)
        assertGetPublication(
          { branchName, head, metadata: publishedMetadata },
          git
        );
      return true;
    },
    checkoutBranchFromFetched: (
      branchName: string,
      parentBranchName: string,
      options
    ) => {
      const previousMetadata = git.getSha(`refs/branch-metadata/${branchName}`);
      validateNewParent(branchName, parentBranchName);
      assertBranch(parentBranchName);
      const { head, base } = options?.source ?? {
        head: git.readFetchHead(),
        base: git.readFetchBase(),
      };
      git.forceCheckoutNewBranch(branchName, head, { preserveIgnored: true });
      assertFetchedCheckout(branchName, head, git);
      assertFetchedMetadata(branchName, previousMetadata, git);
      if (git.getShaOrThrow(branchName) !== head) {
        throw new PreconditionsFailedError(
          `${branchName} changed while getting the stack. Please retry.`
        );
      }
      git.setRemoteTracking({ remote, branchName, sha: head });
      assertFetchedCheckout(branchName, head, git);
      assertFetchedMetadata(branchName, previousMetadata, git);

      const publishedMetadata = updateMeta(branchName, {
        ...readMetadataRef(branchName),
        frozen: readMetadataRef(branchName).frozen ?? options?.importFrozen,
        validationResult: 'VALID',
        parentBranchName,
        parentBranchRevision: base,
        branchRevision: head,
        children: cache.branches[branchName]?.children ?? [],
      });
      if (options?.source)
        assertGetPublication(
          { branchName, head, metadata: publishedMetadata },
          git
        );
      cache.currentBranch = branchName;
    },
    rebaseBranchOntoFetched: (branchName: string, options) => {
      const previousMetadata = git.getSha(`refs/branch-metadata/${branchName}`);
      assertBranchEditable(branchName);
      const cachedMeta = assertBranchIsValidAndNotTrunkAndGetMeta(branchName);

      const { head, base } = options?.source ?? {
        head: git.readFetchHead(),
        base: git.readFetchBase(),
      };
      git.setRemoteTracking({ remote, branchName, sha: head });
      if (options?.source)
        assertFetchedMetadata(branchName, previousMetadata, git);
      assertBranchEditable(branchName);

      let from = cachedMeta.parentBranchRevision;
      if (options?.source) {
        const sharedHead = git.getMergeBase(cachedMeta.branchRevision, head);
        // Reconcile unique commits without replaying a parent's old history.
        if (git.getMergeBase(from, sharedHead) === from) from = sharedHead;
      }

      // setting the current branch to this branch is correct in either case
      // failure case, we want it so that currentBranchOverride will be set
      // success case, it ends up as HEAD after the rebase.
      cache.currentBranch = branchName;
      if (
        git.rebase({
          onto: head,
          from,
          branchName,
          restackCommitterDateIsAuthorDate,
          preserveOtherRefs: options?.preserveOtherRefs,
        }) === 'REBASE_CONFLICT'
      ) {
        return {
          result: 'REBASE_CONFLICT',
          rebasedBranchBase: base,
        };
      }
      if (options?.source)
        assertFetchedMetadata(branchName, previousMetadata, git);
      handleSuccessfulRebase(branchName, base, {
        verifyPublication: Boolean(options?.source),
      });
      return { result: 'REBASE_DONE' };
    },
  };
}

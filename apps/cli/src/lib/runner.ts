import {
  preflightSyncRecovery,
  readOwnedSyncRecovery,
} from '../actions/sync/sync_recovery';
import { preflightGetRecovery } from '../actions/sync/get_recovery';
import { assertGetOperationAvailable } from '../actions/sync/remote_update_graph';
import { withLandingLock } from '../actions/land_scoped';
import { loadLandingProgress } from './landing_progress';
import { allowLandingContinuation } from '../actions/land_replay';
// Why does an open source CLI include telemetry?
// We the creators want to understand how people are using the tool
// All metrics logged are listed plain to see, and are non blocking in case the server is unavailable.
import { assertNoPendingLanding } from './landing_progress';
import yargs from 'yargs';
import chalk from 'chalk';
import { version } from '../../package.json';
import { init, selectInitTrunk } from '../actions/init';
import { repoConfigFactory } from './spiffy/repo_config_spf';
import { TGit } from './git/git';
import { assertDeleteRecoveryEditable } from '../actions/delete_recovery';
import { continueConfigFactory } from './spiffy/continuation_spf';
import { prepareDelete } from '../actions/delete_branch';
import { planFileSplit } from '../actions/split_file_plan';
import {
  assertAbsorbContinuationAvailable,
  assertAbsorbContinuationEnvironment,
} from '../actions/absorb_recovery';
import { assertFileSplitAvailable } from '../actions/split_file_recovery';
import {
  initContext,
  initContextLite,
  TContext,
  TContextLite,
} from './context';
import { getCacheLock, TCacheLock } from './engine/cache_lock';
import {
  BadTrunkOperationError,
  ConcurrentExecutionError,
  DetachedError,
  ExitFailedError,
  KilledError,
  PreconditionsFailedError,
  RebaseConflictError,
  UntrackedBranchError,
} from './errors';
import { composeGit } from './git/git';
import { TGlobalArguments } from './global_arguments';
import { tracer } from './utils/tracer';
import { CommandFailedError, CommandKilledError } from './git/runner';
import {
  assertBranchEditable,
  assertContinuationBranchesEditable,
} from './engine/frozen_branch';

export async function graphite(
  args: yargs.Arguments & TGlobalArguments,
  canonicalName: string,
  handler: (context: TContext) => Promise<void>
): Promise<void> {
  return graphiteInternal(args, canonicalName, {
    repo: true as const,
    run: handler,
  });
}

/** Read-only inspections share the engine without mutation/recovery cleanup. */
export async function graphiteInspection(
  args: yargs.Arguments & TGlobalArguments,
  handler: (context: TContext) => Promise<void>,
  opts?: { readonly physicalCheckout?: boolean }
): Promise<void> {
  try {
    const git = composeGit();
    const lite = initContextLite({ ...args, inspection: true });
    // Engine diagnostics must never become part of the branch-name data stream.
    lite.splog.debug = args.debug
      ? (message: string) => {
          process.stderr.write(`${message}\n`);
        }
      : () => void 0;
    const context = initContext(lite, git, {
      ...args,
      ...opts,
      inspection: true,
    });
    await handler(context);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`ERROR: ${message}\n`);
    if (
      (args.debug || process.env.DEBUG) &&
      error instanceof Error &&
      error.stack
    )
      process.stderr.write(`${error.stack}\n`);
    process.exitCode = 1;
  }
}

/** Metadata-only commands avoid incidental cache/recovery/PR-info cleanup. */
export async function graphiteMetadata(
  args: yargs.Arguments & TGlobalArguments,
  handler: (context: TContext) => Promise<void>
): Promise<void> {
  try {
    const context = initContext(
      initContextLite({ ...args, inspection: true }),
      composeGit(),
      { ...args, metadataOnly: true }
    );
    await handler(context);
  } catch (error: unknown) {
    process.stderr.write(
      `ERROR: ${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}

export async function graphiteWithoutRepo(
  args: yargs.Arguments & TGlobalArguments,
  canonicalName: string,
  handler: (context: TContextLite) => Promise<void>
): Promise<void> {
  return graphiteInternal(args, canonicalName, {
    repo: false as const,
    run: handler,
  });
}

// Keep startup protections and context selection in one lifecycle.
// eslint-disable-next-line max-lines-per-function
async function graphiteInternal(
  args: yargs.Arguments & TGlobalArguments,
  canonicalName: string,
  handler: TGraphiteCommandHandler
): Promise<void> {
  const isZeroDepthLog = isZeroDepthLogCommand(canonicalName, args);
  const isSubmitPreview =
    canonicalName === 'submit' && args['dry-run'] === true;
  if (await inspectPendingSyncLog(args, canonicalName, handler)) return;
  const handlerMaybeWithCacheLock = handler.repo
    ? {
        ...handler,
        cacheLock: getCacheLock(),
      }
    : { ...handler, cacheLock: undefined };
  process.on('SIGINT', (): never => {
    handlerMaybeWithCacheLock.cacheLock?.release();
    // End all current traces abruptly.
    tracer.allSpans.forEach((s) => s.end(undefined, new KilledError()));
    // eslint-disable-next-line no-restricted-syntax
    process.exit(1);
  });
  const git = composeGit();
  try {
    if (handler.repo) preflightOwnedRecovery(canonicalName);
    const landingContinuation =
      canonicalName === 'continue' && allowLandingContinuation();
    if (handler.repo && !isZeroDepthLog && !landingContinuation)
      assertNoPendingLanding();
    if (canonicalName === 'continue') assertAbsorbContinuationEnvironment();
    const continueData =
      canonicalName === 'continue'
        ? continueConfigFactory.load(undefined, { preserveInvalid: true }).data
        : undefined;
    const owned = hasOwnedContinuation(continueData);
    if (canonicalName === 'split' && args['by-file'] !== undefined)
      preflightFileSplit(args);
    if (isZeroDepthLog && !git.getCurrentBranchName())
      throw new DetachedError();
    // Known frozen targets must stop before ordinary context repair can write refs.
    if (
      ['modify', 'edit', 'squash', 'split', 'pop', 'fold', 'reorder'].includes(
        canonicalName
      )
    ) {
      const currentBranch = git.getCurrentBranchName();
      if (currentBranch) assertBranchEditable(currentBranch);
    }
    if (canonicalName === 'move') {
      const source =
        typeof args.source === 'string'
          ? args.source
          : args.source === undefined
          ? git.getCurrentBranchName()
          : undefined;
      if (source) assertBranchEditable(source);
    }
    if (continueData) assertAbsorbContinuationAvailable(continueData);
    if (continueData && git.rebaseInProgress()) {
      const activeBranch = git.getRebaseHead();
      // Owned sync validates the active branch against its exact saved replay.
      if (activeBranch && !continueData.sync)
        assertBranchEditable(activeBranch);
      assertContinuationBranchesEditable(continueData, activeBranch);
      assertDeleteRecoveryEditable(continueData.delete);
      assertFileSplitAvailable(continueData);
    }
    await preflightLifecycle(args, canonicalName, git);
    const contextLite = initContextLite({
      ...args,
      userEmail: git.getUserEmail(),
      inspection: isZeroDepthLog || isSubmitPreview,
    });
    await tracer.span(
      {
        name: 'command',
        resource: canonicalName,
        meta: {
          user: contextLite.userEmail ?? 'NotFound',
          version: version,
          gtInteractive: process.env.GRAPHITE_INTERACTIVE ? 'true' : 'false',
          processArgv: process.argv.join(' '),
        },
      },
      async () => {
        if (!handlerMaybeWithCacheLock.repo) {
          await handlerMaybeWithCacheLock.run(contextLite);
          return;
        }

        const structural =
          ['move', 'fold', 'reorder'].includes(canonicalName) ||
          (canonicalName === 'split' && args['by-file'] !== undefined) ||
          (canonicalName === 'create' && args.insert === true) ||
          (continueData?.insert !== undefined && git.rebaseInProgress());
        const preserveStructuralMetadata =
          structural &&
          repoConfigFactory
            .load(undefined, { preserveInvalid: true })
            .graphiteInitialized();
        const context = initContext(contextLite, git, {
          ...args,
          inspection:
            isZeroDepthLog || isSubmitPreview || owned || landingContinuation,
          previewPrInfo: isSubmitPreview,
          preserveMetadata:
            preserveStructuralMetadata ||
            (canonicalName === 'reorder' && args.stack === true),
        });
        return await graphiteHelper(
          canonicalName,
          handlerMaybeWithCacheLock,
          context
        );
      }
    );
  } catch (err) {
    handleGraphiteError(err);
    if ((args.debug || process.env.DEBUG) && err.stack) {
      process.stderr.write(`${err.stack}\n`);
    }
    process.exitCode = 1;
  }
}

function isZeroDepthLogCommand(
  canonicalName: string,
  args: yargs.Arguments & TGlobalArguments
): boolean {
  return (
    (canonicalName === 'log' || canonicalName === 'log short') &&
    args.steps === 0 &&
    args.classic !== true
  );
}

async function inspectPendingSyncLog(
  args: yargs.Arguments & TGlobalArguments,
  canonicalName: string,
  handler: TGraphiteCommandHandler
): Promise<boolean> {
  if (
    !handler.repo ||
    (canonicalName !== 'log' && canonicalName !== 'log short')
  )
    return false;
  try {
    const recovery = readOwnedSyncRecovery();
    if (!recovery) return false;
    await graphiteInspection(
      args,
      async (context) => {
        if (
          JSON.stringify(context.continueConfig.data) !==
          JSON.stringify(recovery.data)
        )
          throw new ExitFailedError(
            'Saved sync ownership changed during inspection; recovery preserved.'
          );
        if (
          isZeroDepthLogCommand(canonicalName, args) &&
          !context.engine.currentBranch
        )
          throw new DetachedError();
        await handler.run(context);
      },
      { physicalCheckout: true }
    );
  } catch (error: unknown) {
    process.stderr.write(
      `ERROR: ${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
  return true;
}

function preflightFileSplit(args: yargs.Arguments & TGlobalArguments): void {
  if (args['by-commit'] === true || args['by-hunk'] === true)
    throw new PreconditionsFailedError(
      'File, commit and hunk split modes are mutually exclusive.'
    );
  const selectors = args['by-file'];
  if (
    !Array.isArray(selectors) ||
    !selectors.every((value): value is string => typeof value === 'string')
  )
    throw new PreconditionsFailedError('File split requires pathspec strings.');
  planFileSplit(selectors);
}

/** Resolve protected lifecycle participants without incidental context repair. */
async function preflightLifecycle(
  args: yargs.Arguments & TGlobalArguments,
  canonicalName: string,
  git: TGit
): Promise<void> {
  if (canonicalName === 'get') assertGetOperationAvailable();
  if (canonicalName === 'repo sync' || canonicalName === 'sync')
    assertGetOperationAvailable('Sync');
  const isInit = canonicalName === 'repo init' || canonicalName === 'init';
  if (!isInit && canonicalName !== 'delete') return;
  if (isInit && args.reset === true) return;
  if (isInit && typeof args.trunk === 'string')
    assertBranchEditable(args.trunk);
  if (
    !repoConfigFactory
      .load(undefined, { preserveInvalid: true })
      .graphiteInitialized()
  )
    return;
  const preservingContext = initContext(
    initContextLite({ ...args, inspection: true }),
    git,
    { ...args, inspection: true }
  );
  if (canonicalName === 'delete' && typeof args.name === 'string')
    await prepareDelete(
      { branchName: args.name, force: args.force === true },
      preservingContext
    );
  if (isInit)
    args.trunk = await selectInitTrunk(
      { trunk: typeof args.trunk === 'string' ? args.trunk : undefined },
      preservingContext
    );
}

// eslint-disable-next-line max-params
async function graphiteHelper(
  canonicalName: string,
  handler: TGraphiteCommandHandlerWithCacheLock,
  context: TContext
): Promise<{
  cacheBefore: string;
  cacheAfter: string;
}> {
  const cacheBefore = context.engine.debug;
  let commandFailed = true;

  try {
    if (
      canonicalName !== 'repo init' &&
      !context.repoConfig.graphiteInitialized()
    ) {
      await init({}, context);
      context.splog.info(
        `Anthracite was not initialized; setup is now complete.`
      );
      context.splog.newline();
    }

    const landing =
      canonicalName === 'continue' ? loadLandingProgress() : undefined;
    if (landing?.replay)
      await withLandingLock(async () => await handler.run(context), landing);
    else await handler.run(context);
    commandFailed = false;
  } catch (err) {
    if (
      err.constructor === DetachedError &&
      context.engine.rebaseInProgress()
    ) {
      throw new DetachedError(
        `Did you mean to run ${chalk.cyan(`an continue`)}?`
      );
    }
    throw err;
  } finally {
    try {
      context.engine.persist(commandFailed);
    } catch (persistError) {
      context.engine.clear();
      context.splog.debug(`Failed to persist Anthracite cache`);
    }
    handler.cacheLock.release();
  }

  return { cacheBefore, cacheAfter: context.engine.debug };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function handleGraphiteError(err: any): void {
  switch (err.constructor) {
    case CommandKilledError:
    case KilledError: // the user doesn't need a message if they ended an
    case RebaseConflictError: // we've already logged a message
      // pass
      return;

    case UntrackedBranchError:
    case BadTrunkOperationError:
    case ExitFailedError:
    case ConcurrentExecutionError:
    case PreconditionsFailedError:
    case CommandFailedError:
    default:
      process.stderr.write(`ERROR: ${err.message}\n`);
      return;
  }
}

// typescript is fun!
type TGraphiteCommandHandler =
  | { repo: true; run: (context: TContext) => Promise<void> }
  | {
      repo: false;
      run: (contextLite: TContextLite) => Promise<void>;
    };
type TGraphiteCommandHandlerWithCacheLock = {
  run: (context: TContext) => Promise<void>;
  cacheLock: TCacheLock;
};

function hasOwnedContinuation(
  data: ReturnType<typeof continueConfigFactory.load>['data'] | undefined
): boolean {
  return Boolean(data?.get || data?.sync || data?.absorb);
}

function preflightOwnedRecovery(command: string): void {
  if (!preflightSyncRecovery(command)) preflightGetRecovery(command);
}

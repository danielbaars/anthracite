import path from 'path';
import chalk from 'chalk';
import stripAnsi from 'strip-ansi';
import { GRAPHITE_COLORS } from '../lib/colors';
import { TContext } from '../lib/context';
import { getOtherWorktreeBranches } from '../lib/git/worktrees';
import { clearPromptResultLine, suggest } from '../lib/utils/prompts_helpers';
import { getBranchInfo } from './show_branch';
import {
  projectSyncReconciliationDisplay,
  readSyncReconciliation,
} from '../lib/engine/sync_reconciliation';

function getUntrackedBranchNames(context: TContext) {
  return context.engine.allBranchNames.filter(
    (branchName) =>
      !context.engine.isTrunk(branchName) &&
      !context.engine.isBranchTracked(branchName)
  );
}

/** Pending intent may select a graph, but never supplies a checkout marker. */
export function getLogSelectionBranch(context: TContext): string {
  if (context.engine.currentBranch || !context.continueConfig.data.sync)
    return context.engine.currentBranchPrecondition;
  const operation = context.continueConfig.data.sync;
  const pending = operation?.active?.branchName;
  const expected = operation?.expected.find(
    (entry) => entry.branchName === pending
  );
  return pending &&
    context.engine.branchExists(pending) &&
    context.engine.isBranchTracked(pending) &&
    context.engine.getRevision(pending) === expected?.head
    ? pending
    : context.engine.trunk;
}

export function getPendingSyncLogNotice(context: TContext): string | undefined {
  if (!context.continueConfig.data.sync) return undefined;
  if (context.engine.currentBranch)
    return `Pending sync; checked out: ${context.engine.currentBranch}.`;
  const pending = context.continueConfig.data.sync.active?.branchName;
  const anchor = getLogSelectionBranch(context);
  return pending === anchor
    ? `Pending sync: ${anchor} (detached HEAD; selection anchor only).`
    : `Pending sync: detached HEAD; selection anchor: ${anchor} (pending participant unavailable).`;
}

export function logAction(
  opts: {
    style: 'SHORT' | 'FULL';
    reverse: boolean;
    steps: number | undefined;
    branchName: string;
    showUntracked?: boolean;
  },
  context: TContext
): void {
  const { hidden, lines } = getSyncReconciliationDisplay(context);
  const logOutput = (
    hidden.has(opts.branchName)
      ? []
      : getStackLines(
          {
            short: opts.style === 'SHORT',
            reverse: opts.reverse,
            branchName: opts.branchName,
            indentLevel: 0,
            steps: opts.steps,
            sortForDisplay: true,
            showParentEdges: true,
            hidden,
            worktreeLabels: new Map(
              [...getOtherWorktreeBranches()].map(([branch, directory]) => [
                branch,
                path.basename(directory),
              ])
            ),
          },
          context
        )
  )
    .concat(
      opts.showUntracked
        ? [
            '',
            chalk.yellowBright(`Untracked branches:`),
            ...getUntrackedBranchNames(context).filter(
              (name) => !hidden.has(name)
            ),
          ]
        : []
    )
    .concat(lines)
    .join('\n');

  const notice = getPendingSyncLogNotice(context);
  context.splog.page(notice ? `${notice}\n${logOutput}` : logOutput);
}

export function getSyncReconciliationDisplay(context: TContext): {
  readonly hidden: ReadonlySet<string>;
  readonly lines: readonly string[];
} {
  const { entries } = readSyncReconciliation();
  if (!entries.length) return { hidden: new Set(), lines: [] };
  const branchNames = context.engine.allBranchNames;
  const live = new Set(branchNames);
  const scopes = projectSyncReconciliationDisplay(
    entries,
    branchNames.flatMap((branchName) => {
      const parentBranchName = context.engine.getParent(branchName);
      return parentBranchName ? [{ branchName, parentBranchName }] : [];
    })
  );
  const hidden = new Set(scopes.flatMap(({ branches }) => [...branches]));
  const lines = [
    '',
    'Pending reconciliation',
    ...scopes.flatMap(({ entry, branches }) => {
      const dependents = [...branches].filter(
        (name) =>
          name !== entry.branch && name !== entry.formerParent && live.has(name)
      );
      const survivor = `'${entry.branch.replace(/'/g, `'\\''`)}'`;
      return [
        `  ${entry.branch} (PR #${entry.pullRequest}): replay onto ${entry.pullRequestBase} pending.`,
        `    Former parent: ${
          entry.formerParent
        } at ${entry.formerParentHead.slice(0, 8)} (PR #${
          entry.formerParentPr
        } merged); retained for recovery.`,
        ...(dependents.length
          ? [`    Deferred dependents: ${dependents.sort().join(', ')}.`]
          : []),
        `    Preview local archive: an sync --archive-reconciliation ${survivor} --dry-run`,
      ];
    }),
  ];
  return { hidden, lines };
}

export function logForConflictStatus(
  rebaseHead: string,
  context: TContext
): void {
  getStackLines(
    {
      short: true,
      reverse: false,
      branchName: rebaseHead,
      indentLevel: 0,
      steps: 1,
      noStyleBranchName: true,
    },
    context
  ).forEach((line) => process.stderr.write(`${line}\n`));
}

export async function interactiveBranchSelection(
  opts: {
    message: string;
    omitCurrentBranch?: boolean;
    showUntracked?: boolean;
    omitBranches?: readonly string[];
    allowedBranches?: readonly string[];
    initialBranch?: string;
  },
  context: TContext
): Promise<string> {
  const choices = getStackLines(
    {
      short: true,
      reverse: false,
      branchName: context.engine.trunk,
      indentLevel: 0,
      omitCurrentBranch: opts.omitCurrentBranch,
      noStyleBranchName: true,
    },
    context
  )
    .map((stackLine) => ({
      title: stackLine,
      value: ((stackLine) =>
        stackLine.substring(stackLine.lastIndexOf('  ') + 2))(
        stripAnsi(stackLine)
      ),
    }))
    .concat(
      opts.showUntracked
        ? getUntrackedBranchNames(context).map((branchName) => ({
            title: branchName,
            value: branchName,
          }))
        : []
    )
    .filter(
      (choice) =>
        !opts.omitBranches?.includes(choice.value) &&
        (!opts.allowedBranches || opts.allowedBranches.includes(choice.value))
    );
  const indexOfCurrentIfPresent = choices.findIndex(
    (choice) =>
      choice.value ===
      (opts.initialBranch ??
        (opts.omitCurrentBranch
          ? context.engine.getParentPrecondition(
              context.engine.currentBranchPrecondition
            )
          : context.engine.currentBranch))
  );

  const initial =
    indexOfCurrentIfPresent !== -1
      ? indexOfCurrentIfPresent
      : choices.length - 1;

  const chosenBranch = (
    await context.prompts({
      type: 'autocomplete',
      name: 'branch',
      message: opts.message,
      choices,
      initial,
      suggest,
    })
  ).branch;

  clearPromptResultLine();
  context.splog.debug(`Selected ${chosenBranch}`);
  return chosenBranch;
}

type TPrintStackArgs = {
  short: boolean;
  reverse: boolean;
  branchName: string;
  indentLevel: number;
  omitCurrentBranch?: boolean;
  noStyleBranchName?: boolean; // Currently only implemented for short = true
  steps?: number;
  sortForDisplay?: boolean;
  showParentEdges?: boolean;
  worktreeLabels?: ReadonlyMap<string, string>;
  hidden?: ReadonlySet<string>;
};

function getLogShortColor(toColor: string, index: number): string {
  return chalk.rgb(
    ...GRAPHITE_COLORS[Math.floor(index / 2) % GRAPHITE_COLORS.length]
  )(toColor);
}

function getStackLines(args: TPrintStackArgs, context: TContext): string[] {
  const overallIndent = { value: 0 };
  const outputDeep = [
    getUpstackExclusiveLines({ ...args, overallIndent }, context),
    getBranchLines({ ...args, skipBranchingLine: args.steps === 0 }, context),
    getDownstackExclusiveLines(args, context),
  ];

  const lines = args.reverse ? outputDeep.reverse().flat() : outputDeep.flat();
  return lines.flatMap((line, index) => {
    if (!args.short) {
      return line;
    }
    // This lambda is for finalizing log short formatting
    const circleIndex = line.indexOf('◯');
    const arrowIndex = line.indexOf('▸');
    const branchNameAndDetails = line.slice(arrowIndex + 1);

    const replaceCircle =
      !args.noStyleBranchName &&
      context.engine.currentBranch &&
      branchNameAndDetails.split(' ')[0] === context.engine.currentBranch;

    const formatted = `${line
      .slice(0, arrowIndex)
      .split('')
      .map(getLogShortColor)
      .map((c) => (replaceCircle ? c.replace('◯', '◉') : c))
      .join('')}${' '.repeat(
      overallIndent.value * 2 + 3 - arrowIndex
    )}${getLogShortColor(line.slice(arrowIndex + 1), circleIndex)}`;

    const nextLine = lines[index + 1];
    const prefix = line.slice(0, arrowIndex);
    // Only log output gets stems; selectors and conflict status keep branch-only rows.
    if (
      !args.showParentEdges ||
      !prefix.endsWith('◯') ||
      !nextLine?.startsWith(`${prefix}▸`)
    )
      return [formatted];

    const branchName = branchNameAndDetails.split(' ')[0];
    const nextBranchName = nextLine.slice(arrowIndex + 1).split(' ')[0];
    const parent = args.reverse ? branchName : nextBranchName;
    const child = args.reverse ? nextBranchName : branchName;
    return context.engine.getChildren(parent).includes(child)
      ? [
          formatted,
          `${prefix.slice(0, -1)}│`.split('').map(getLogShortColor).join(''),
        ]
      : [formatted];
  });
}

function getDownstackExclusiveLines(
  args: TPrintStackArgs,
  context: TContext
): string[] {
  if (args.steps === 0 || context.engine.isTrunk(args.branchName)) {
    return [];
  }

  const outputDeep = [
    context.engine.trunk,
    ...context.engine.getRelativeStack(args.branchName, {
      recursiveParents: true,
    }),
  ]
    .filter((name) => !args.hidden?.has(name))
    .slice(-(args.steps ?? 0))
    .map((branchName) =>
      // skip the branching line for downstack because we show 1 child per branch
      getBranchLines({ ...args, branchName, skipBranchingLine: true }, context)
    );

  // opposite of the rest of these because we got the list from trunk upward
  return args.reverse ? outputDeep.flat() : outputDeep.reverse().flat();
}

function getUpstackInclusiveLines(
  args: TPrintStackArgs & { overallIndent: { value: number } },
  context: TContext
): string[] {
  const outputDeep = [
    getUpstackExclusiveLines(args, context),
    getBranchLines(args, context),
  ];

  return args.reverse ? outputDeep.reverse().flat() : outputDeep.flat();
}

function getUpstackExclusiveLines(
  args: TPrintStackArgs & { overallIndent: { value: number } },
  context: TContext
): string[] {
  if (args.steps === 0) {
    return [];
  }
  const children = context.engine
    .getChildren(args.branchName)
    .filter(
      (child) =>
        !args.hidden?.has(child) &&
        (!args.omitCurrentBranch ||
          child !== context.engine.currentBranchPrecondition)
    );
  const numChildren = children.length;
  // Ordinary log presentation has a stable order independent of tip dates.
  // Shared selectors and conflict output retain the engine's traversal order.
  if (args.sortForDisplay) children.sort();
  return children.flatMap((child, i) =>
    getUpstackInclusiveLines(
      {
        ...args,
        steps: args.steps ? args.steps - 1 : undefined,
        branchName: child,
        indentLevel:
          args.indentLevel + (args.reverse ? numChildren - i - 1 : i),
      },
      context
    )
  );
}

function getBranchLines(
  args: TPrintStackArgs & {
    overallIndent?: { value: number };
    skipBranchingLine?: boolean;
  },
  context: TContext
): string[] {
  const children = context.engine
    .getChildren(args.branchName)
    .filter((name) => !args.hidden?.has(name));
  const numChildren =
    children.length -
    (args.omitCurrentBranch &&
    children.includes(context.engine.currentBranchPrecondition)
      ? 1
      : 0);

  if (args.overallIndent) {
    args.overallIndent.value = Math.max(
      args.overallIndent.value,
      args.indentLevel
    );
  }

  const worktreeLabel = args.worktreeLabels?.get(args.branchName);
  const worktreeSuffix = worktreeLabel ? ` (${worktreeLabel})` : '';

  // `an log short` case
  if (args.short) {
    return [
      `${'│ '.repeat(args.indentLevel)}${'◯'}${
        args.skipBranchingLine || numChildren <= 2
          ? ''
          : (args.reverse ? '─┬' : '─┴').repeat(numChildren - 2)
      }${
        args.skipBranchingLine || numChildren <= 1
          ? ''
          : args.reverse
          ? '─┐'
          : '─┘'
      }▸${args.branchName}${
        !args.noStyleBranchName &&
        context.engine.isBranchFrozen(args.branchName)
          ? ' (frozen)'
          : ''
      }${
        args.noStyleBranchName || context.engine.isBranchFixed(args.branchName)
          ? ''
          : ` ${chalk.reset(`(needs restack)`)}`
      }${worktreeSuffix}`,
    ];
  }

  // `an log` case
  const outputDeep = [
    args.skipBranchingLine
      ? []
      : getBranchingLine({
          numChildren,
          reverse: args.reverse,
          indentLevel: args.indentLevel,
        }),
    getInfoLines(
      { ...args, noStem: args.reverse && numChildren === 0 },
      context
    ),
  ];

  return args.reverse ? outputDeep.reverse().flat() : outputDeep.flat();
}

function getBranchingLine(args: {
  numChildren: number;
  reverse: boolean;
  indentLevel: number;
}): string[] {
  // return type is array so that we don't add lines to the output in the empty case
  if (args.numChildren < 2) {
    return [];
  }
  const [middleBranch, lastBranch] = args.reverse
    ? ['──┬', '──┐']
    : ['──┴', '──┘'];

  return [
    getPrefix(args.indentLevel) +
      '├'.concat(
        middleBranch.repeat(args.numChildren > 2 ? args.numChildren - 2 : 0),
        lastBranch
      ),
  ];
}

function getInfoLines(
  args: Omit<TPrintStackArgs, 'short'> & { noStem?: boolean },
  context: TContext
): string[] {
  const isCurrent = args.branchName === context.engine.currentBranch;
  return getBranchInfo(
    {
      branchName: args.branchName,
      displayAsCurrent: isCurrent,
      showCommitNames: args.reverse ? 'REVERSE' : 'STANDARD',
      trimHeader: true,
    },
    context
  )
    .map((line, index) =>
      index === 0
        ? `${line}${
            args.worktreeLabels?.has(args.branchName)
              ? ` (${args.worktreeLabels.get(args.branchName)})`
              : ''
          }`
        : line
    )
    .map(
      (line, index) =>
        `${getPrefix(args.indentLevel)}${
          index === 0
            ? isCurrent
              ? chalk.cyan('◉')
              : '◯'
            : args.noStem
            ? ' '
            : '│'
        } ${line}`
    )
    .concat([getPrefix(args.indentLevel) + (args.noStem ? ' ' : '│')]);
}

function getPrefix(indentLevel: number): string {
  return '│  '.repeat(indentLevel);
}

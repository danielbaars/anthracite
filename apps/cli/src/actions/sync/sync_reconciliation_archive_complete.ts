import {
  readSyncReconciliation,
  reconciliationBranchName,
} from '../../lib/engine/sync_reconciliation';
import { ExitFailedError } from '../../lib/errors';
import { gitEnvironmentOverrides } from '../../lib/git/environment_overrides';
import {
  archiveEvidenceRefs,
  archiveGit,
  archiveLocations,
  archivePrefix,
  archiveRefRevision,
  SyncReconciliationArchive,
  syncReconciliationArchiveSchema,
} from './sync_reconciliation_archive_plan';

export function readSyncReconciliationArchive(
  branch: string
):
  | { readonly record: SyncReconciliationArchive; readonly completed: boolean }
  | undefined {
  if (!reconciliationBranchName.safeParse(branch).success) {
    throw new ExitFailedError('Specify the exact surviving branch name.');
  }
  if (gitEnvironmentOverrides.some((key) => process.env[key] !== undefined)) {
    throw new ExitFailedError(
      'Archive without Git repository or index overrides.'
    );
  }
  const refs = archiveGit([
    'for-each-ref',
    '--format=%(refname)',
    `${archivePrefix(branch)}/`,
  ])
    .split('\n')
    .filter(Boolean);
  if (!refs.length) return undefined;

  const receipts = refs.filter((ref) => ref.endsWith('/record'));
  if (receipts.length !== 1) {
    throw new ExitFailedError(
      `Completed archive evidence for ${branch} is missing or ambiguous.`
    );
  }
  const receipt = receipts[0];
  const record = readArchiveRecord(receipt);
  const locations = archiveLocations(record);
  if (
    record.entry.branch !== branch ||
    receipt !== `${locations.root}/record`
  ) {
    throw new ExitFailedError(
      `Completed archive identity for ${branch} does not match ${receipt}.`
    );
  }
  const pending = readSyncReconciliation().entries.find(
    (entry) => entry.branch === branch
  );
  if (pending) {
    if (JSON.stringify(pending) !== JSON.stringify(record.entry)) {
      throw new ExitFailedError(
        `A new pending reconciliation for ${branch} overlaps a previous archive. Both records are preserved.`
      );
    }
    verifyEvidenceNamespace(record, refs);
    return { record, completed: false };
  }
  for (const original of [record.entry.branch, record.entry.formerParent]) {
    if (
      archiveRefRevision(`refs/heads/${original}`) ||
      archiveRefRevision(`refs/branch-metadata/${original}`)
    ) {
      throw new ExitFailedError(
        `Original branch name ${original} is in use again; the previous archive is preserved.`
      );
    }
  }
  verifyArchiveReferences(record, refs);
  return { record, completed: true };
}

function readArchiveRecord(receipt: string): SyncReconciliationArchive {
  const revision = archiveRefRevision(receipt);
  try {
    const record = syncReconciliationArchiveSchema.parse(
      JSON.parse(archiveGit(['cat-file', 'blob', revision]))
    );
    if (
      archiveGit(['hash-object', '--stdin'], {
        input: JSON.stringify(record),
      }) === revision
    ) {
      return record;
    }
  } catch (error) {
    throw new ExitFailedError(
      `Could not read completed archive record ${receipt}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  throw new ExitFailedError(`Completed archive record ${receipt} has changed.`);
}

function verifyEvidenceNamespace(
  record: SyncReconciliationArchive,
  refs: readonly string[]
): readonly (readonly [string, string])[] {
  const { root } = archiveLocations(record);
  const expected = archiveEvidenceRefs(record);
  const allowed = new Set([`${root}/record`, ...expected.map(([ref]) => ref)]);
  if (refs.some((ref) => !allowed.has(ref))) {
    throw new ExitFailedError(
      `Archive evidence for ${record.entry.branch} is conflicting.`
    );
  }
  return expected;
}

function verifyArchiveReferences(
  record: SyncReconciliationArchive,
  refs: readonly string[]
): void {
  const locations = archiveLocations(record);
  const expected = verifyEvidenceNamespace(record, refs);
  for (const [ref, revision] of expected) {
    const type =
      ref.startsWith('refs/heads/') || ref.includes('/commits/')
        ? 'commit'
        : 'blob';
    if (
      archiveRefRevision(ref) !== revision ||
      archiveGit(['cat-file', '-t', revision], { allowMissing: true }) !== type
    ) {
      throw new ExitFailedError(
        `Completed archive reference ${ref} is missing or changed.`
      );
    }
  }
  for (const name of [locations.survivor, locations.formerParent]) {
    if (archiveRefRevision(`refs/branch-metadata/${name}`)) {
      throw new ExitFailedError(
        `Completed archive branch ${name} is now tracked.`
      );
    }
  }
}

import { ExitFailedError } from '../../lib/errors';
import { getSha } from '../../lib/git/get_sha';
import {
  CommandFailedError,
  CommandKilledError,
  runGitCommand,
} from '../../lib/git/runner';

type PublishedHead = {
  ref: string;
  head: string;
  endpoints: readonly string[];
  prEndpoint: string;
};

export type SubmitPushPlan =
  | { kind: 'push' | 'unknown' }
  | ({ kind: 'published' } & PublishedHead);

type PushSettings = {
  endpoints: string[];
  prEndpoint: string;
  config: Map<string, string[]>;
  mappings: { from: string; to: string }[];
};

/** Snapshot remote refs once per endpoint for the preview and confirmation. */
export function planSubmitPushes(
  remote: string,
  branches: ReadonlyMap<string, string>,
  always: boolean
): ReadonlyMap<string, SubmitPushPlan> {
  const settings = always ? undefined : readPushSettings(remote);
  const remoteRefs = settings?.endpoints.map((endpoint) =>
    readRemoteRefs(endpoint)
  );

  return new Map(
    Array.from(branches, ([branch, head]): [string, SubmitPushPlan] => {
      if (always) return [branch, { kind: 'push' }];
      if (!settings || !remoteRefs || !remoteRefs.every((refs) => !!refs))
        return [branch, { kind: 'unknown' }];
      const ref = destinationRef(settings, branch);
      if (!ref) return [branch, { kind: 'unknown' }];
      if (remoteRefs.some((refs) => refs?.get(ref) !== head))
        return [branch, { kind: 'push' }];
      return [
        branch,
        {
          kind: 'published',
          ref,
          head,
          endpoints: settings.endpoints,
          prEndpoint: settings.prEndpoint,
        },
      ];
    })
  );
}

export function assertPublishedSubmitHead(
  remote: string,
  branch: string,
  planned: PublishedHead
): void {
  const sourceRef = `refs/heads/${branch}`;
  const settings = readPushSettings(remote);
  const changedPublication = () =>
    new ExitFailedError(
      `Cannot verify the already published head of ${branch}: local inputs or the remote destinations changed or are unavailable. Inspect and rerun submit.`
    );
  if (
    !settings ||
    settings.prEndpoint !== planned.prEndpoint ||
    settings.endpoints.length !== planned.endpoints.length ||
    !settings.endpoints.every(
      (url, index) => url === planned.endpoints[index]
    ) ||
    destinationRef(settings, branch) !== planned.ref ||
    !settings.endpoints.every(
      (endpoint) =>
        readRemoteRefs(endpoint, planned.ref)?.get(planned.ref) === planned.head
    )
  )
    throw changedPublication();

  // A verified push ref also covers the named PR source when both resolve to it.
  const sourceWasVerified =
    sourceRef === planned.ref &&
    settings.endpoints.includes(settings.prEndpoint);
  if (
    !sourceWasVerified &&
    readRemoteRefs(remote, sourceRef)?.get(sourceRef) !== planned.head
  )
    throw new ExitFailedError(
      `Remote PR source ${branch} does not confirm the planned commit; inspect and rerun submit.`
    );
  if (getSha(sourceRef) !== planned.head) throw changedPublication();
}

function readPushSettings(remote: string): PushSettings | undefined {
  const output = readGit(['config', '--null', '--list']);
  if (output === undefined) return;
  const config = new Map<string, string[]>();
  for (const entry of output.split('\0').filter(Boolean)) {
    const endOfKey = entry.indexOf('\n');
    const key = endOfKey < 0 ? entry : entry.slice(0, endOfKey);
    const value = endOfKey < 0 ? 'true' : entry.slice(endOfKey + 1);
    const values = config.get(key) ?? [];
    values.push(value);
    config.set(key, values);
  }
  const key = `remote.${remote}`;
  // Those modes may perform work beyond the selected branch, even for an equal ref.
  const inactive = (name: string) =>
    ['', 'false', 'no', 'off', '0'].includes(
      config.get(name)?.at(-1)?.toLowerCase() ?? ''
    );
  if (
    !inactive(`${key}.mirror`) ||
    !inactive('push.followtags') ||
    !inactive('submodule.recurse') ||
    !['', 'no'].includes(config.get('push.recursesubmodules')?.at(-1) ?? '') ||
    config.has('push.pushoption') ||
    config.has(`remotes.${remote}`) ||
    ['proxy', 'proxyauthmethod', 'receivepack', 'uploadpack', 'vcs'].some(
      (setting) => config.has(`${key}.${setting}`)
    ) ||
    [
      ...(config.get(`${key}.url`) ?? []),
      ...(config.get(`${key}.pushurl`) ?? []),
    ].some((url) => /[\r\n]/.test(url))
  )
    return;
  const endpoints = readGitLines([
    'remote',
    'get-url',
    '--push',
    '--all',
    '--',
    remote,
  ]);
  const prEndpoints = readGitLines(['remote', 'get-url', '--', remote]);
  if (
    !endpoints?.length ||
    prEndpoints?.length !== 1 ||
    [...endpoints, ...prEndpoints].some(
      (endpoint) => !usesKnownTransport(endpoint)
    )
  )
    return;
  const [prEndpoint] = prEndpoints;
  // ls-remote treats URL rewrites and remote aliases independently of push.
  if (
    endpoints.some(
      (endpoint) =>
        readGitLines(['ls-remote', '--get-url', '--', endpoint])?.join('\n') !==
        endpoint
    )
  )
    return;
  const mappings = [];
  for (const rule of config.get(`${key}.push`) ?? []) {
    const match = /^\+?(refs\/[^:\s]+):(refs\/[^:\s]+)$/.exec(rule);
    if (!match) return;
    const [, from, to] = match;
    if (
      from.includes('*') !== to.includes('*') ||
      [from, to].some(
        (ref) =>
          readGit(['check-ref-format', '--refspec-pattern', ref]) === undefined
      )
    )
      return;
    mappings.push({ from, to });
  }
  return { endpoints, prEndpoint, config, mappings };
}

function usesKnownTransport(endpoint: string): boolean {
  // Git's helper protocol can independently implement upload-pack and receive-pack.
  const scheme = /^([^/:]+):\/\//.exec(endpoint)?.[1];
  return (
    !!endpoint &&
    !/^[^/:]+::/.test(endpoint) &&
    (!scheme || ['file', 'git', 'ssh', 'http', 'https'].includes(scheme))
  );
}

function destinationRef(
  settings: PushSettings,
  branch: string
): string | undefined {
  const source = `refs/heads/${branch}`;
  if (
    branch === 'tag' ||
    readGit([
      '-c',
      'core.warnAmbiguousRefs=true',
      'rev-parse',
      '--verify',
      '--symbolic-full-name',
      '--end-of-options',
      branch,
    ]) !== source
  )
    return;
  // An unqualified argument to git push can use an explicit remote mapping.
  for (const { from, to } of settings.mappings) {
    const [prefix, suffix] = from.split('*');
    if (suffix === undefined) {
      if (from === source) return to;
    } else {
      if (
        source.startsWith(prefix) &&
        source.endsWith(suffix) &&
        source.length >= prefix.length + suffix.length
      )
        return checkedRef(
          to.replace('*', () =>
            source.slice(prefix.length, source.length - suffix.length)
          )
        );
    }
  }
  const mode = settings.config.get('push.default')?.at(-1);
  if (mode === 'upstream' || mode === 'tracking') {
    const upstream = settings.config.get(`branch.${branch}.merge`) ?? [];
    if (upstream.length === 1) return checkedRef(upstream[0]);
  }
  return source;
}

function checkedRef(ref: string): string | undefined {
  return ref.startsWith('refs/') &&
    readGit(['check-ref-format', ref]) !== undefined
    ? ref
    : undefined;
}

function readRemoteRefs(
  endpoint: string,
  ref?: string
): Map<string, string> | undefined {
  const output = readGit([
    'ls-remote',
    '--refs',
    '--',
    endpoint,
    ...(ref ? [ref] : []),
  ]);
  if (output === undefined) return;
  const refs = new Map<string, string>();
  for (const line of output.split('\n').filter(Boolean)) {
    const match = /^([0-9a-f]{40}|[0-9a-f]{64})\t(refs\/.+)$/.exec(line);
    if (!match || refs.has(match[2])) return;
    refs.set(match[2], match[1]);
  }
  return refs;
}

function readGitLines(args: string[]): string[] | undefined {
  return readGit(args, true)?.replace(/\n$/, '').split('\n');
}

function readGit(args: string[], noTrim = false): string | undefined {
  try {
    // Push URLs can contain credentials. Keep command details out of diagnostics and tracing.
    return runGitCommand({
      args,
      onError: 'throw',
      resource: null,
      options: { noTrim },
    });
  } catch (error) {
    if (error instanceof CommandFailedError) return;
    if (error instanceof CommandKilledError)
      throw new ExitFailedError(
        'Git push destination inspection was interrupted. Rerun submit.'
      );
    throw error;
  }
}

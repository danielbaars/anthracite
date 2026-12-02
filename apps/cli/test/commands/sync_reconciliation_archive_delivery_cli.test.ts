import { execFileSync } from 'child_process';
import { expect } from 'chai';
import fs from 'fs-extra';
import { z } from 'zod';
import { getTestCliCommand } from '../../src/lib/utils/test_cli_command';
import { FrozenGetFixture } from '../lib/fixtures/frozen_get_cli';
import {
  prepareIndependentSyncArchive,
  prepareSyncArchive,
} from '../lib/fixtures/sync_archive_cli';
import { McpCliClient } from '../lib/mcp_client';

describe('sync reconciliation archive delivery', function () {
  this.timeout(120000);

  it('prints a copyable preview command for a literal survivor in full and short logs', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      const survivor = "split/it's-$HOME";
      prepareSyncArchive(fixture, { survivor });
      const before = fixture.observe();
      const refs = fixture.git(fixture.consumer, 'show-ref');
      const [executable, entry = ''] = getTestCliCommand([]);
      for (const route of [['log'], ['log', 'short'], ['ls']]) {
        const output = fixture.ok(...route).output;
        expect(output).to.include('Pending reconciliation');
        const previewCommand = output.match(
          /^\s*Preview local archive: (an sync --archive-reconciliation .+ --dry-run)$/mu
        )?.[1];
        expect(previewCommand, output).to.be.a('string');
        const preview = execFileSync(
          '/bin/sh',
          [
            '-c',
            `bin=$1
entry=$2
an() {
  if [ -n "$entry" ]; then set -- "$entry" "$@"; fi
  "$bin" "$@" --no-interactive
}
${previewCommand}`,
            'archive-preview',
            executable,
            entry,
          ],
          { cwd: fixture.consumer, env: fixture.env, encoding: 'utf8' }
        );
        expect(preview).to.include(`Archive reconciliation for ${survivor}`);
      }
      expect(fixture.observe()).to.deep.equal(before);
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(refs);
    } finally {
      fixture.cleanup();
    }
  });

  it('explains archive inspection and deliberate consent on every sync route', () => {
    const fixture = new FrozenGetFixture(false);
    try {
      for (const route of [['sync'], ['repo', 'sync'], ['repo', 's']]) {
        const help = fixture
          .ok(...route, '--help')
          .output.replace(/\s+/gu, ' ');
        expect(help).to.include('--archive-reconciliation');
        expect(help).to.include('retains commits and tracking data');
        expect(help).to.include('prints local archive refs for git log');
        expect(help).to.include('--dry-run');
        expect(help).to.include('--yes');
        expect(help).to.include('--abort ends an active sync');
        const completion = fixture
          .ok('--get-yargs-completions', 'an', ...route, '--')
          .output.split('\n')
          .map((line) => line.split(':')[0]);
        expect(completion).to.include('--archive-reconciliation');
        expect(completion).to.include('--dry-run');
        expect(completion).to.include('--yes');
      }
    } finally {
      fixture.cleanup();
    }
  });
});

describe('sync reconciliation archive through MCP', function () {
  this.timeout(120000);

  it('archives one case through MCP and keeps the independent case protected on the next sync', async () => {
    const fixture = new FrozenGetFixture(false);
    const connection = new McpCliClient(fixture.consumer, fixture.env);
    try {
      const local = prepareSyncArchive(fixture);
      const other = prepareIndependentSyncArchive(fixture);
      const liveRefs = fixture.git(fixture.consumer, 'show-ref');
      const remote = fixture.git(fixture.remote, 'show-ref');
      const serviceCalls = fs.readFileSync(fixture.ghCalls, 'utf8');
      await connection.connect();
      const learning = await connection.client.callTool({
        name: 'learn_an',
        arguments: {},
      });
      const guide = readToolText(learning.content).replace(/\s+/gu, ' ');
      expect(guide).to.include('--archive-reconciliation');
      expect(guide).to.include('prints local archive refs');
      expect(guide).to.include('inspect the archive');

      const args = ['repo', 's', '--archive-reconciliation', 'child'];
      const preview = await runArchive(connection, fixture.consumer, [
        ...args,
        '--dry-run',
      ]);
      expect(preview.exitCode, preview.stderr).to.equal(0);
      expect(preview.stdout).to.include('Archive reconciliation for child');
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(liveRefs);

      const unconfirmed = await runArchive(connection, fixture.consumer, args);
      expect(unconfirmed.exitCode).to.equal(1);
      expect(unconfirmed.stderr).to.include('Specify --yes');
      expect(fixture.git(fixture.consumer, 'show-ref')).to.equal(liveRefs);

      const archived = await runArchive(connection, fixture.consumer, [
        ...args,
        '--yes',
      ]);
      expect(archived.exitCode, archived.stderr).to.equal(0);
      expect(archived.stdout).to.include('Archived reconciliation for child');
      const saved = archived.stdout.match(
        /^\s*git log (\S+\/survivor)$/mu
      )?.[1];
      expect(saved).to.be.a('string');
      fixture.assertTip(saved ?? '', local);
      expect(fs.readFileSync(fixture.ghCalls, 'utf8')).to.equal(serviceCalls);

      const deferred = fixture
        .ok('sync', '--no-delete')
        .output.match(/Deferred: [^\n]+/u)?.[0];
      expect(deferred)
        .to.include('independent-child')
        .and.to.include('independent-parent');
      for (const route of [['log'], ['log', 'short']]) {
        const output = fixture.ok(...route).output;
        expect(output).to.include('independent-child (PR #4)');
        expect(output).to.include(
          "--archive-reconciliation 'independent-child'"
        );
        expect(output).not.to.include('child (PR #2)');
      }
      fixture.assertTip('independent-child', other);
      expect(
        fixture.git(fixture.consumer, 'branch', '--show-current')
      ).to.equal('main');
      expect(fixture.git(fixture.remote, 'show-ref')).to.equal(remote);
      const deletion = fixture.run(['delete', 'independent-child', '--force']);
      expect(deletion.status).to.equal(1);
      expect(deletion.output).to.include('pending reconciliation');
      expect(connection.errors).to.deep.equal([]);
    } finally {
      await connection.close();
      fixture.cleanup();
    }
  });
});

async function runArchive(
  connection: McpCliClient,
  cwd: string,
  args: readonly string[]
) {
  const response = await connection.client.callTool({
    name: 'run_an_cmd',
    arguments: { args, cwd, why: 'Exercise the local fixture archive route' },
  });
  return z
    .object({ exitCode: z.number(), stdout: z.string(), stderr: z.string() })
    .parse(JSON.parse(readToolText(response.content)));
}

function readToolText(content: unknown): string {
  const [message] = z
    .tuple([z.object({ type: z.literal('text'), text: z.string() })])
    .parse(content);
  return message.text;
}

import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CanonError } from '../src/core.ts';
import { countCalls, parseDays, probeServer, serversOf, toolPrefix, usageReport } from '../src/usage.ts';

const NOW = Date.parse('2026-09-24T12:00:00Z');
const DAY = 86_400_000;

const call = (id: string, name: string, at: string, session = 's1'): string =>
  JSON.stringify({
    type: 'assistant',
    timestamp: at,
    sessionId: session,
    message: { content: [{ type: 'tool_use', id, name, input: {} }] },
  });

function transcripts(files: Record<string, string[]>): string {
  const dir = mkdtempSync(join(tmpdir(), 'canon-usage-'));
  for (const [name, lines] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, `${lines.join('\n')}\n`);
    utimesSync(path, new Date(NOW), new Date(NOW));
  }
  return dir;
}

test('only real calls count: not a deferred-tools record, a repeated id, an old call or another server', () => {
  const dir = transcripts({
    'project-a/one.jsonl': [
      call('a1', 'mcp__context7__query-docs', '2026-09-20T10:00:00Z'),
      call('a1', 'mcp__context7__query-docs', '2026-09-20T10:00:00Z'),
      call('a2', 'mcp__context7__resolve-library-id', '2026-09-21T10:00:00Z', 's2'),
      call('old', 'mcp__context7__query-docs', '2026-06-01T10:00:00Z'),
      call('b1', 'mcp__railway__list_projects', '2026-09-20T10:00:00Z'),
      JSON.stringify({
        type: 'attachment',
        timestamp: '2026-09-20T10:00:00Z',
        attachment: { entries: [{ name: 'mcp__context7__query-docs', type: 'tool_use' }] },
      }),
      'not json but mentions "tool_use" and mcp__context7__',
    ],
    'project-b/two.jsonl': [call('c1', 'mcp__codebase-memory-mcp__search_graph', '2026-09-22T10:00:00Z', 's3')],
  });

  const calls = countCalls(dir, ['context7', 'codebase-memory-mcp', 'codegraph'], NOW - 30 * DAY);

  assert.deepEqual(calls.context7, { calls: 2, sessions: 2 });
  assert.deepEqual(calls['codebase-memory-mcp'], { calls: 1, sessions: 1 });
  assert.deepEqual(calls.codegraph, { calls: 0, sessions: 0 });
});

test('a transcript untouched since before the window is not even read', () => {
  const dir = transcripts({ 'p/old.jsonl': [call('x', 'mcp__context7__query-docs', '2026-09-20T10:00:00Z')] });
  utimesSync(join(dir, 'p/old.jsonl'), new Date(NOW - 100 * DAY), new Date(NOW - 100 * DAY));

  assert.equal(countCalls(dir, ['context7'], NOW - 30 * DAY).context7?.calls, 0);
  assert.deepEqual(countCalls(join(dir, 'missing'), ['context7'], 0), { context7: { calls: 0, sessions: 0 } });
});

test('a server name becomes the prefix Claude Code gives its tools', () => {
  assert.equal(toolPrefix('context7'), 'mcp__context7__');
  assert.equal(toolPrefix('codebase-memory-mcp'), 'mcp__codebase-memory-mcp__');
  assert.equal(toolPrefix('claude.ai Claude Docs'), 'mcp__claude_ai_Claude_Docs__');
});

function project(servers: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'canon-usage-project-'));
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: servers }));
  return dir;
}

test('the servers of a project are its stdio entries; a project without .mcp.json has none', () => {
  const dir = project({
    context7: { command: 'npx', args: ['-y', 'x'] },
    remote: { type: 'http', url: 'https://example.com/mcp' },
  });

  assert.deepEqual(Object.keys(serversOf(dir)), ['context7']);
  assert.deepEqual(serversOf(mkdtempSync(join(tmpdir(), 'canon-usage-empty-'))), {});
});

test('the report pairs each server with its measured definitions and its calls; a failing probe does not stop it', async () => {
  const dir = project({ alpha: { command: 'a' }, beta: { command: 'b' } });
  const rows = await usageReport(dir, {
    days: 30,
    now: NOW,
    transcripts: transcripts({ 'p/s.jsonl': [call('1', 'mcp__alpha__go', '2026-09-23T10:00:00Z')] }),
    probe: async (server) => {
      if (server.command === 'b') throw new Error('did not start');
      return { tools: 3, bytes: 2048 };
    },
  });

  assert.deepEqual(rows[0], {
    server: 'alpha',
    calls: { calls: 1, sessions: 1 },
    definitions: { tools: 3, bytes: 2048 },
  });
  assert.equal(rows[1]?.failure, 'did not start');
  assert.equal(rows[1]?.definitions, undefined);
});

test('the probe speaks MCP to a real process: initialize, then tools/list, and measures the definitions', async () => {
  const script = join(mkdtempSync(join(tmpdir(), 'canon-usage-server-')), 'server.mjs');
  writeFileSync(
    script,
    `import { createInterface } from 'node:readline';
const tools = [{ name: 'one', description: 'x'.repeat(100) }, { name: 'two', description: 'y' }];
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.method === 'initialize') console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { capabilities: {} } }));
  if (message.method === 'tools/list') console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools } }));
});`,
  );

  const result = await probeServer({ command: 'node', args: [script], env: {} }, tmpdir());

  assert.equal(result.tools, 2);
  assert.ok(result.bytes > 100);
  await assert.rejects(probeServer({ command: 'canon-no-such-binary', args: [], env: {} }, tmpdir()));
});

test('--days must be a positive whole number', () => {
  assert.equal(parseDays('90'), 90);
  for (const bad of ['0', '-3', '2.5', 'many', '']) {
    assert.throws(
      () => parseDays(bad),
      (error) => error instanceof CanonError && error.code === 'ARG_INVALID',
      bad,
    );
  }
});

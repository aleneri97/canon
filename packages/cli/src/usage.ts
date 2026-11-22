import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ENCODING, ERROR_CODE, FILE, INDENT, MCP, MS_PER_DAY, SYMBOL } from './constants.ts';
import { CanonError, ui } from './core.ts';
import { messages } from './messages.ts';

export type McpServer = { command: string; args: string[]; env: Record<string, string> };
export type Definitions = { tools: number; bytes: number };
export type Calls = { calls: number; sessions: number };

// Reads the servers a project declares in `.mcp.json`. Anything that is not a stdio server is skipped.
export function serversOf(projectDir: string): Record<string, McpServer> {
  const path = join(projectDir, FILE.mcp);
  if (!existsSync(path)) return {};

  const raw = JSON.parse(readFileSync(path, ENCODING)) as { mcpServers?: Record<string, Record<string, unknown>> };
  return Object.fromEntries(
    Object.entries(raw.mcpServers ?? {}).flatMap(([name, entry]): [string, McpServer][] =>
      typeof entry.command === 'string'
        ? [
            [
              name,
              {
                command: entry.command,
                args: Array.isArray(entry.args) ? entry.args.map(String) : [],
                env: typeof entry.env === 'object' && entry.env !== null ? (entry.env as Record<string, string>) : {},
              },
            ],
          ]
        : [],
    ),
  );
}

// Claude Code names a tool `mcp__<server>__<tool>`, with anything but letters, digits, `_` and `-` turned into `_`.
export const toolPrefix = (server: string): string => `mcp__${server.replace(/[^a-zA-Z0-9_-]/g, '_')}__`;

function* transcriptFiles(dir: string, sinceMs: number): Generator<string> {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* transcriptFiles(path, sinceMs);
    else if (entry.name.endsWith(MCP.transcriptExtension) && statSync(path).mtimeMs >= sinceMs) yield path;
  }
}

type Block = { type?: string; id?: string; name?: string };
type Line = { type?: string; timestamp?: string; sessionId?: string; message?: { content?: unknown } };

// Counts real calls: a `tool_use` block in an assistant message. A deferred-tools record also names the
// tool but is a definition, not a call, and a block can be written on more than one line, so ids are deduplicated.
export function countCalls(dir: string, servers: string[], sinceMs: number): Record<string, Calls> {
  const prefixes = servers.map((server) => [server, toolPrefix(server)] as const);
  const totals = Object.fromEntries(servers.map((server) => [server, { calls: 0, sessions: new Set<string>() }]));
  const seen = new Set<string>();

  for (const file of transcriptFiles(dir, sinceMs)) {
    for (const text of readFileSync(file, ENCODING).split('\n')) {
      if (!text.includes(MCP.toolUseMarker) || !text.includes(MCP.toolPrefix)) continue;

      let line: Line;
      try {
        line = JSON.parse(text) as Line;
      } catch {
        continue;
      }
      if (line.type !== 'assistant' || !Array.isArray(line.message?.content)) continue;
      if (line.timestamp === undefined || Date.parse(line.timestamp) < sinceMs) continue;

      for (const block of line.message.content as Block[]) {
        if (block.type !== MCP.toolUse || block.name === undefined || block.id === undefined || seen.has(block.id))
          continue;
        const server = prefixes.find(([, prefix]) => block.name?.startsWith(prefix))?.[0];
        if (server === undefined) continue;
        seen.add(block.id);
        const total = totals[server];
        if (total === undefined) continue;
        total.calls += 1;
        total.sessions.add(line.sessionId ?? file);
      }
    }
  }

  return Object.fromEntries(
    Object.entries(totals).map(([server, total]) => [server, { calls: total.calls, sessions: total.sessions.size }]),
  );
}

// Starts the server and asks it for `tools/list` over stdio, as an MCP client does: this is the fixed cost every
// session pays, since the definitions load whether or not a tool is called.
export type Prober = (server: McpServer, cwd: string) => Promise<Definitions>;

export const probeServer: Prober = (server, cwd) =>
  new Promise((resolve, reject) => {
    const child = spawn(server.command, server.args, {
      cwd,
      env: { ...process.env, ...server.env },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const tools: unknown[] = [];
    let buffer = '';
    let done = false;

    const finish = (outcome: () => void): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      outcome();
    };
    const timer = setTimeout(() => finish(() => reject(new Error(messages.usage.probeTimeout))), MCP.probeTimeoutMs);
    const send = (message: Record<string, unknown>): void => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: MCP.jsonrpc, ...message })}\n`);
    };

    child.on('error', (error) => finish(() => reject(error)));
    child.on('exit', () => finish(() => reject(new Error(messages.usage.probeExited))));
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString(ENCODING);
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const text of lines) {
        let reply: { id?: number; result?: { tools?: unknown[]; nextCursor?: string } };
        try {
          reply = JSON.parse(text);
        } catch {
          continue;
        }
        if (reply.id === MCP.initializeId) {
          send({ method: MCP.initialized });
          send({ id: MCP.listId, method: MCP.list });
        } else if (reply.id === MCP.listId) {
          tools.push(...(reply.result?.tools ?? []));
          finish(() => resolve({ tools: tools.length, bytes: Buffer.byteLength(JSON.stringify(tools)) }));
        }
      }
    });

    send({
      id: MCP.initializeId,
      method: MCP.initialize,
      params: { protocolVersion: MCP.protocolVersion, capabilities: {}, clientInfo: MCP.client },
    });
  });

export type UsageOptions = {
  days: number;
  now?: number;
  transcripts?: string;
  probe?: Prober;
};

export type UsageRow = { server: string; definitions: Definitions | undefined; failure?: string; calls: Calls };

export async function usageReport(projectDir: string, options: UsageOptions): Promise<UsageRow[]> {
  const servers = serversOf(projectDir);
  const names = Object.keys(servers);
  const since = (options.now ?? Date.now()) - options.days * MS_PER_DAY;
  const calls = countCalls(options.transcripts ?? join(homedir(), MCP.transcriptsDir), names, since);
  const probe = options.probe ?? probeServer;

  return Promise.all(
    names.map(async (server): Promise<UsageRow> => {
      const row = { server, calls: calls[server] ?? { calls: 0, sessions: 0 } };
      try {
        return { ...row, definitions: await probe(servers[server] as McpServer, projectDir) };
      } catch (error) {
        return { ...row, definitions: undefined, failure: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
}

const kilobytes = (bytes: number): string => `${(bytes / MCP.bytesPerKilobyte).toFixed(1)} KB`;

export function printUsage(rows: UsageRow[], days: number): void {
  const { usage: words } = messages;
  ui.say();
  ui.say(`${INDENT}${ui.bold(words.title)}${INDENT}${ui.dim(words.window(days))}`);
  ui.say();

  if (rows.length === 0) {
    ui.say(`${INDENT}${words.none}`);
    ui.say();
    return;
  }

  const width = Math.max(...rows.map((row) => row.server.length));
  for (const row of rows) {
    const cost =
      row.definitions === undefined
        ? ui.bad(row.failure ?? '')
        : words.cost(row.definitions.tools, kilobytes(row.definitions.bytes));
    const used = row.calls.calls === 0 ? ui.warn(words.never) : words.calls(row.calls.calls, row.calls.sessions);
    ui.say(`${INDENT}${INDENT}${row.server.padEnd(width)}${INDENT}${cost}${INDENT}${SYMBOL.bullet} ${used}`);
  }
  ui.say();
  ui.say(`${INDENT}${ui.dim(words.note)}`);
  ui.say();
}

export function parseDays(text: string): number {
  const days = Number(text);
  if (!Number.isInteger(days) || days <= 0) {
    throw new CanonError(ERROR_CODE.ARG_INVALID, messages.usage.invalidDays(text));
  }
  return days;
}

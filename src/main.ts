#!/usr/bin/env node
/**
 * CLI entry point.
 *
 * Usage: openapi-mock <spec.yaml> [--port 3000] [--host 0.0.0.0]
 *                    [--realistic] [--dynamic] [--seed N] [--validate] [--watch]
 *
 * Exit codes:
 *   0  clean shutdown
 *   1  failed to load spec
 *   2  bad args
 */

import { serve } from '@hono/node-server';
import { watch } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './installer.js';
import { loadSpecFromFile, SpecLoadError } from './loader.js';

interface CliArgs {
  spec: string;
  port: number;
  host: string;
  realistic: boolean;
  dynamic: boolean;
  seed: number;
  validate: boolean;
  watch: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs | { help: true } | null {
  const args: CliArgs = {
    spec: '',
    port: 3000,
    host: '0.0.0.0',
    realistic: false,
    dynamic: false,
    seed: 1,
    validate: false,
    watch: false,
    help: false,
  };
  const rest = argv.slice(2);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--help' || a === '-h') return { help: true };
    if (a === '--port') {
      args.port = Number(rest[++i]);
      if (!Number.isFinite(args.port)) return null;
    } else if (a === '--host') {
      args.host = rest[++i] ?? '0.0.0.0';
    } else if (a === '--realistic') {
      args.realistic = true;
    } else if (a === '--dynamic') {
      args.dynamic = true;
    } else if (a === '--validate') {
      args.validate = true;
    } else if (a === '--watch') {
      args.watch = true;
    } else if (a === '--seed') {
      args.seed = Number(rest[++i]);
      if (!Number.isFinite(args.seed)) return null;
    } else if (!a.startsWith('--')) {
      if (!args.spec) args.spec = a;
      else return null;
    } else {
      return null;
    }
  }
  if (!args.spec) return null;
  return args;
}

const HELP = `openapi-mock — mock HTTP server from an OpenAPI spec

Usage:
  openapi-mock <spec.yaml> [options]

Options:
  --port N         port to listen on (default 3000)
  --host HOST      host to bind to (default 0.0.0.0)
  --realistic      use realistic defaults (emails, uuids, dates)
  --dynamic        regenerate response data on every request
  --seed N         RNG seed for realistic/dynamic modes (default 1)
  --validate       validate incoming request bodies, return 422 on mismatch
  --watch          reload spec on file change
  -h, --help       show this message

Exit codes:
  0  clean shutdown
  1  failed to load spec
  2  bad args
`;

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv);
  if (parsed === null) {
    process.stderr.write(HELP);
    process.exit(2);
  }
  if ('help' in parsed && parsed.help) {
    process.stdout.write(HELP);
    process.exit(0);
  }
  const args = parsed as CliArgs;
  const specPath = resolve(args.spec);

  let reloadServer: (() => void) | null = null;

  const start = (): (() => void) => {
    let spec;
    try {
      spec = loadSpecFromFile(specPath);
    } catch (err) {
      if (err instanceof SpecLoadError) {
        process.stderr.write(`error: ${err.message}\n`);
      } else {
        process.stderr.write(`error: ${(err as Error).message}\n`);
      }
      process.exit(1);
    }
    const app = createApp(spec, {
      realistic: args.realistic,
      dynamic: args.dynamic,
      validateRequests: args.validate,
      seed: args.seed,
    });
    const server = serve({ fetch: app.fetch, port: args.port, hostname: args.host });
    process.stderr.write(
      `openapi-mock listening on http://${args.host}:${args.port} (spec: ${specPath})\n`,
    );
    return () => server.close();
  };

  let stop = start();

  const reload = (): void => {
    process.stderr.write('reloading spec...\n');
    stop();
    stop = start();
  };
  reloadServer = reload;

  process.on('SIGHUP', () => reloadServer?.());

  if (args.watch) {
    watch(specPath, { persistent: true }, (event) => {
      if (event === 'change') reloadServer?.();
    });
  }

  const shutdown = (): void => {
    stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// Only run main if invoked as CLI, not when imported by tests.
const invokedAsCli =
  process.argv[1] && (process.argv[1].endsWith('main.js') || process.argv[1].endsWith('main.ts'));
if (invokedAsCli) {
  main().catch((err) => {
    process.stderr.write(`fatal: ${(err as Error).stack ?? err}\n`);
    process.exit(1);
  });
}

export { parseArgs, HELP };

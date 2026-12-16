import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import type { Registry } from '../registry.js';
import { DEFAULT_SETTINGS_PATH, readRequired } from '../folder-files.js';
import { type Listen, PortInUse } from '../web/http.js';
import { createWebServer } from '../web/server.js';
import { serverFolderNames, type WebFileDeps } from '../web/server-folders.js';

const USAGE = 'Usage: self-maintaining-mcp ui --servers <dir> [--port <n>] [--settings <adapt.yaml>]';

export const DEFAULT_PORT = 4848;

// From the package root, like DEFAULT_SETTINGS_PATH: ../../../ from src/pipeline/commands/ and dist/pipeline/commands/.
export const STATIC_DIR = fileURLToPath(new URL('../../../web/', import.meta.url));

export type UiDeps = CommandDeps &
  WebFileDeps & {
    readonly listen: Listen;
    readonly token: string;  // random per start, made by src/bin.ts
    readonly newId: () => string;  // for jobs
    readonly commands: Registry;  // what the page runs, the same commands as the CLI
  };

const parsePort = (text: string): number | undefined => (/^\d{1,5}$/.test(text) && Number(text) <= 65_535 ? Number(text) : undefined);

export const ui = defineCommand({
  summary: 'Open the web UI on a folder of server folders',
  cliOnly: true,
  usage: USAGE,
  options: { servers: { type: 'string' }, port: { type: 'string' }, settings: { type: 'string' } },
  required: ['servers'],
  run: async ({ servers: serversArg, port: portArg, settings = DEFAULT_SETTINGS_PATH }, deps: UiDeps) => {
    const port = portArg === undefined ? DEFAULT_PORT : parsePort(portArg);
    if (port === undefined) {
      deps.stderr(USAGE);
      return EXIT.usage;
    }
    const servers = resolve(serversArg);
    const defaults = await readRequired(settings, deps.readFile);
    const names = await serverFolderNames(servers, deps);
    if (names.length === 0) {
      deps.stderr(`${servers} holds no server folder: each is a folder with a pipeline.yaml`);
      return EXIT.failed;
    }
    const listener = await deps.listen(port, (bound) => createWebServer({ ...deps, servers, defaults, port: bound, staticDir: STATIC_DIR })).catch((error: unknown) => {
      if (error instanceof PortInUse) return error;
      throw error;
    });
    if (listener instanceof PortInUse) {
      deps.stderr(listener.message);
      return EXIT.failed;
    }
    deps.stderr(`  web UI · ${names.length} server folder${names.length === 1 ? '' : 's'}`);
    deps.stderr(`  → http://127.0.0.1:${listener.port}/?token=${deps.token}`);
    await listener.closed;
    return EXIT.ok;
  },
});

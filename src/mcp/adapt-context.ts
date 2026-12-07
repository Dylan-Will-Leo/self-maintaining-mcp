import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Neighbours } from './neighbours.js';
import type { PermissionFile } from './permission-file.js';
import type { ServerConfig } from './server-config.js';
import type { SourceFile } from './source-file.js';
import type { ToolSnapshot } from './tool-snapshot.js';
import type { UsageEvent } from './usage-event.js';

export type AdaptContext = {
  readonly window: { readonly from: string; readonly to: string };
  readonly tools: readonly Tool[];
  readonly toolSnapshot?: ToolSnapshot;
  readonly config: ServerConfig;
  readonly permissions: PermissionFile;
  readonly events: readonly UsageEvent[];
  readonly source?: readonly SourceFile[];
  readonly neighbours?: Neighbours;  // the server folder's neighbours.yaml, when it has one
};

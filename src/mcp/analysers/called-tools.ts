import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { canonicalJson } from '../../shared/index.js';
import type { AdaptContext } from '../adapt-context.js';
import type { Signals } from '../signals.js';

export const calledTools = (ctx: AdaptContext, signals: Signals): Tool[] =>
  ctx.tools.filter((tool) => (signals.tools.get(tool.name)?.calls ?? 0) > 0);

export const toolDefinitions = (tools: readonly Tool[]): string =>
  canonicalJson(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })));

import { describe, expect, it } from 'vitest';
import * as mcp from '../src/mcp/index.js';

describe('toolchain', () => {
  it('import_mcpEntryPoint_resolves', () => {
    expect(mcp).toBeTypeOf('object');
  });
});

import { describe, expect, it } from 'vitest';
import * as mcp from '../src/mcp/index.js';
import vitestConfig from '../vitest.config.js';

const MIN_TIMEOUT_MS = 30_000;

describe('toolchain', () => {
  it('import_mcpEntryPoint_resolves', () => {
    expect(mcp).toBeTypeOf('object');
  });

  it('vitestConfig_timeouts_allowSlowGitOnWindows', () => {
    expect(vitestConfig.test?.testTimeout).toBeGreaterThanOrEqual(MIN_TIMEOUT_MS);
    expect(vitestConfig.test?.hookTimeout).toBeGreaterThanOrEqual(MIN_TIMEOUT_MS);
  });
});

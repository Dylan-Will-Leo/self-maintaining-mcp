import type { ApiSpec } from './api-spec.js';
import type { Observation } from './observation.js';
import type { ToolBindings } from './tool-bindings.js';

export type SpecContext = {
  readonly server: string;
  readonly before: ApiSpec;
  readonly after: ApiSpec;
  readonly observations: readonly Observation[];
  readonly bindings: ToolBindings;
  readonly tools: readonly { readonly name: string; readonly description?: string | undefined; readonly inputSchema?: unknown }[];
  readonly changelog?: string;
};

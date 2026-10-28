import type { Collector } from '../collector.js';
import { createGatewayLogsCollector } from './gateway-logs.js';
import { createProductionProbeCollector } from './production-probe.js';
import { createSandboxProbeCollector } from './sandbox-probe.js';
import { createSpecSourceCollector } from './spec-source.js';

export type Phase0CollectorDeps = { readonly readGatewayLog?: () => Promise<string> };

const noGatewayLog = () => Promise.reject(new Error('no gateway log given: pass --gateway-log'));

export const phase0Collectors = ({ readGatewayLog = noGatewayLog }: Phase0CollectorDeps = {}): Collector[] => [
  createSpecSourceCollector(),
  createSandboxProbeCollector(),
  createProductionProbeCollector(),
  createGatewayLogsCollector({ readLog: readGatewayLog }),
];

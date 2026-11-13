import { createHash } from 'node:crypto';
import { z } from 'zod';
import { type SpecReport, SpecReportSchema } from '../api/index.js';
import { type AdaptReport, AdaptReportSchema, type ReportDeadLetter as AdaptReportDeadLetter } from '../mcp/index.js';
import { type Finding, type Urgency, UrgencySchema } from '../shared/index.js';
import { type RoutedAnalyserName, ROUTES, type SpecialistName } from './routing.js';

export class InvalidReport extends Error {
  override readonly name = 'InvalidReport';

  constructor(
    readonly source: string,
    detail: string,
    options?: ErrorOptions,
  ) {
    super(`${source}: ${detail}`, options);
  }
}

export type CodeFactoryReport = AdaptReport | SpecReport;

export type ReportDeadLetter = AdaptReportDeadLetter | SpecReport['deadLetters'][number];

type RoutedFinding = Finding & { readonly analyser: RoutedAnalyserName };

export type WorkItem = {
  readonly id: string;
  readonly specialist: SpecialistName;
  readonly target: Finding['target'];
  readonly findings: readonly Finding[];
  readonly urgency: Urgency;
  readonly handoff?: { readonly from: string; readonly reason: string };  // set on a follow-up: the work item that handed off, and why
};

export type Intake = {
  readonly workItems: readonly WorkItem[];
  readonly needsPerson: readonly Finding[];
  readonly deadLetters: readonly ReportDeadLetter[];
};

export function buildWorkItems(reports: readonly unknown[]): Intake {
  const parsed = reports.map(parseReport);
  const findings = parsed.flatMap((report): readonly RoutedFinding[] => report.findings).toSorted(byUrgencyThenId);
  // Findings are sorted by urgency, so a group's first finding has its highest urgency.
  const groups = new Map<string, Omit<WorkItem, 'id'> & { findings: Finding[] }>();
  const needsPerson: Finding[] = [];

  for (const finding of findings) {
    const route = ROUTES[finding.analyser];
    if (route === 'needs-person') {
      needsPerson.push(finding);
      continue;
    }
    const key = JSON.stringify([route, finding.target.kind, finding.target.name]);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { specialist: route, target: finding.target, findings: [finding], urgency: finding.urgency });
    else group.findings.push(finding);
  }

  const workItems = [...groups.values()].map((group) => ({ id: workItemId(group.findings), ...group })).toSorted(byUrgencyThenId);
  return { workItems, needsPerson, deadLetters: parsed.flatMap((report): readonly ReportDeadLetter[] => report.deadLetters) };
}

export const isSpecReport = (report: CodeFactoryReport): report is SpecReport => 'spec' in report;

// Only a spec report has `spec`, so it picks the schema, and an error names that schema's fields.
export function parseReport(report: unknown, index: number): CodeFactoryReport {
  const schema = typeof report === 'object' && report !== null && 'spec' in report ? SpecReportSchema : AdaptReportSchema;
  const result = schema.safeParse(report);
  if (!result.success) throw new InvalidReport(`reports[${index}]`, z.prettifyError(result.error), { cause: result.error });
  return result.data;
}

const workItemId = (findings: readonly Finding[]): string =>
  createHash('sha256')
    .update(findings.map((f) => f.id).toSorted(compareStrings).join('\n'))
    .digest('hex')
    .slice(0, 16);

const urgencyRank = (urgency: Urgency): number => UrgencySchema.options.indexOf(urgency);

const byUrgencyThenId = (a: { urgency: Urgency; id: string }, b: { urgency: Urgency; id: string }): number =>
  urgencyRank(a.urgency) - urgencyRank(b.urgency) || compareStrings(a.id, b.id);

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

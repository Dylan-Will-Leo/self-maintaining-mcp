# Observation signals: `ObservationSignals`

Branch: `feature/api-phase-2--observation-signals`, from `epic/api-phase-2`. Phase 2, ticket 30. Depends on [spec settings](ticket-27-spec-settings.md). Tickets 31 to 33 depend on it.

## What is the problem we are trying to solve?

Collectors write probe and traffic observations, but the spec agent only reads the spec delta. If the spec is unchanged, `runSpecAgent` returns an empty report without looking at observations, so drift, deprecation headers and undocumented endpoints are never reported. Each observation analyser would otherwise rescan the log its own way.

## Who is impacted?

The phase 2 observation analysers, and maintainers whose API changes without the spec saying so.

## What is the proposed solution?

The orchestrator computes `ObservationSignals` once, comparing the newest probe and traffic observations with the newest spec, and passes them to every analyser beside the spec delta. It skips the analysers only when the delta is empty and no signal disagrees with the spec.

## Technical approach

- `src/api/observation-signals.ts`, `computeObservationSignals(ctx)`:

  ```ts
  type ProbeSignal = {
    operation: string;
    collector: 'sandbox-probe' | 'production-probe';
    lastSeen: string;
    status: number;
    documentedStatus: boolean;   // the newest spec lists the status
    shape: FieldChange[];        // shape against the documented response schema; empty when it matches
    deprecation?: string;
    sunset?: string;
  };
  type TrafficSignal = { method: HttpMethod; path: string; operation?: string; count: number; statuses: Record<string, number>; firstSeen: string; lastSeen: string };
  type ObservationSignals = { probes: ProbeSignal[]; traffic: TrafficSignal[] };
  ```

  - Only the newest probe per operation and collector counts. `304` and status `0` keep the previous probe's shape.
  - Traffic is summed over the window in `config/spec.yaml` (`signals.trafficWindowHours`, default 168).
  - Probe shapes are compared with the documented schema through the same `FieldChange` locations the spec delta uses.
- **`ResponseShape` unions, decided:** no. Array items whose types conflict keep the first item's shape, and `shape` gets no change for them. Revisit if `spec-drift` misses real drift.
- `SpecAnalyser.analyse` gains `signals: ObservationSignals`. `runSpecAgent` runs analysers when the delta or the signals disagree with the spec.
- Add `ObservationSignals` to API `## Types` and the glossary as **Observation signals**.

## Definition of done

- [x] Tests written first (TDD): `api/v1` with its recorded responses and `gateway/healthy.jsonl` gives signals that all agree with the spec, and zero findings
- [x] `api/v1-drifted` gives one probe signal with the missing `customer` field
- [x] `gateway/undocumented-path.jsonl` gives a traffic signal with no `operation`
- [x] An unchanged spec with a disagreeing signal runs the analysers
- [x] Typecheck, lint and the relevant tests pass
- [x] API plan `## Types`, design and open question on unions updated

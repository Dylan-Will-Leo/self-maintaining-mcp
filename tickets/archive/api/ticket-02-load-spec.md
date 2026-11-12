# Load an API spec: `loadSpec`

Branch: `feature/api-phase-0--load-spec`, from `epic/api-phase-0`. Phase 0, ticket 2 of 9. Depends on [source config and observation log](ticket-01-source-config-and-observation-log.md).

## What is the problem we are trying to solve?

Nothing reads an OpenAPI spec. The `spec-source` collector must check a spec loads before recording it, and both probes need the operations, parameters and examples to know what to call.

## Who is impacted?

Everyone building collectors, and later the spec agent.

## What is the proposed solution?

Build `loadSpec` as specified in [API contracts](../../../plans/API/OVERVIEW.md#loadspec), with the baseline `api/v1` fixture and the `api/invalid` fixtures it must reject.

## Technical approach

- Add `@apidevtools/swagger-parser` (pinned, as the other dependencies are) and `openapi-types` for `OpenAPIV3` and `OpenAPIV3_1`.
- `src/api/load-spec.ts` exports `loadSpec(text): Promise<ApiSpec>`. `src/api/api-spec.ts` holds `ApiSpec`, `Operation` and `operationKey(method, path)`, using `HttpMethod` from ticket 01's `src/api/http-method.ts`. `src/api/invalid-spec.ts` holds `InvalidSpec`.
- Steps:
  1. Parse with `yaml`, which also reads JSON.
  2. Refuse anything but `openapi: 3.0.x` or `3.1.x`.
  3. Refuse external `$ref`s before calling the parser, so nothing reads files or the network.
  4. Validate and dereference with `swagger-parser`. Self-referencing schemas stay as circular object references.
  5. List operations from `paths`, in spec order. `operationKey` upper-cases the method and empties path parameters: `GET /orders/{}`.
  6. Refuse a duplicate `operationId`, and two operations with the same operation key.
- `api/v1/openapi.yaml` describes the API that `mcp/healthy` serves, with the same fake values. Every parameter and request body has an `example`, so the sandbox probe can call every operation:

  | Operation | Request | Response |
  |---|---|---|
  | `getOrder` `GET /orders/{orderId}` | path `orderId` | `200` `Order`, `404` |
  | `listOrders` `GET /orders` | query `status` (`open`, `shipped`, `refunded`), `limit` (1 to 50), `cursor` | `200` `{ orders: Order[], nextCursor? }` |
  | `createRefund` `POST /orders/{orderId}/refunds` | body `{ amountCents }`, required | `201` `{ refund: { orderId, amountCents } }`, `404`, `422` |
  | `deleteOrder` `DELETE /orders/{orderId}` | path `orderId` | `200` `{ deletedOrderId }`, `404` |

  `Order` is `{ orderId, status, totalCents: integer, customer }`, all required, as a `$ref` under `components/schemas`. Every operation uses one `apiKey` security scheme in the `X-Api-Key` header. `servers` lists `https://api.orders.example.test/v1` and `https://sandbox.orders.example.test/v1`.
- `api/invalid/` holds one spec per refusal: `not-yaml.yaml`, `swagger-2.yaml`, `broken-ref.yaml`, `external-ref.yaml`, `duplicate-operation-id.yaml`.
- `test/fixtures.ts` gains `loadApiFixture(name)` and `loadInvalidApiFixture(name)`, returning the spec text.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `api/v1` loads with four operations and the operation keys above
- [x] Each `api/invalid` spec fails with `InvalidSpec` and a reason naming the problem
- [x] An external `$ref` is refused without any file or network read
- [x] `fixtures/README.md` lists `api/v1` and `api/invalid`
- [x] Typecheck, lint and tests pass

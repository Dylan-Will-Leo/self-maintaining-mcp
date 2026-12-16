import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { type Document, isMap, isSeq, parseDocument } from 'yaml';

const API_DIR = fileURLToPath(new URL('../', import.meta.url));

const AUTH_SERVER = 'https://auth.orders.example.test';

const ORDERS = ['paths', '/orders'];
const ORDER_BY_ID = ['paths', '/orders/{orderId}'];
const ORDER = ['components', 'schemas', 'Order'];
const REFUND_BODY = ['paths', '/orders/{orderId}/refunds', 'post', 'requestBody', 'content', 'application/json', 'schema'];

type Scenario = {
  readonly change: string;
  readonly edit: (doc: Document) => void;
  readonly unbindTool?: string; // the api/v1 binding this scenario drops
  readonly changelog?: string; // written as changelog.md, for a change the spec doesn't show
};

// Each scenario is api/v1 with one change, so an analyser test shows exactly one problem.
const SCENARIOS: Readonly<Record<string, Scenario>> = {
  'v2-removed-endpoint': {
    change: '`deleteOrder` removed.',
    edit: (doc) => doc.deleteIn([...ORDER_BY_ID, 'delete']),
  },
  'v2-required-field': {
    change: '`createRefund` body gains a required string `reason`.',
    edit: (doc) => {
      doc.setIn([...REFUND_BODY, 'properties', 'reason'], doc.createNode({ type: 'string', minLength: 1 }));
      doc.setIn([...REFUND_BODY, 'required'], flow(doc, ['amountCents', 'reason']));
    },
  },
  'v2-removed-response-field': {
    change: '`customer` removed from `Order`, so from the `getOrder` and `listOrders` responses.',
    edit: (doc) => {
      doc.deleteIn([...ORDER, 'properties', 'customer']);
      doc.setIn([...ORDER, 'required'], flow(doc, ['orderId', 'status', 'totalCents']));
    },
  },
  'v2-changed-type': {
    change: '`Order.totalCents` changes from `integer` to `number`.',
    edit: (doc) => {
      doc.setIn([...ORDER, 'properties', 'totalCents', 'type'], 'number');
    },
  },
  'v2-enum-changes': {
    change: '`Order.status` enum: `refunded` removed, `cancelled` added. The `listOrders` `status` parameter is unchanged.',
    edit: (doc) => {
      doc.setIn([...ORDER, 'properties', 'status', 'enum'], flow(doc, ['open', 'shipped', 'cancelled']));
    },
  },
  'v2-auth-changed': {
    change: '`getOrder` needs OAuth (`orders:read`) instead of the API key.',
    edit: (doc) => {
      doc.setIn(
        ['components', 'securitySchemes', 'oauth'],
        doc.createNode({
          type: 'oauth2',
          flows: { clientCredentials: { tokenUrl: `${AUTH_SERVER}/token`, scopes: { 'orders:read': 'Read orders' } } },
        }),
      );
      doc.setIn([...ORDER_BY_ID, 'get', 'security'], doc.createNode([{ oauth: ['orders:read'] }]));
    },
  },
  'v2-deprecated-endpoint': {
    change: '`listOrders` deprecated, with `x-sunset: 2026-11-15`.',
    edit: (doc) => {
      doc.setIn([...ORDERS, 'get', 'deprecated'], true);
      doc.setIn([...ORDERS, 'get', 'x-sunset'], '2026-11-15');
    },
  },
  'v2-renamed-operation': {
    change: '`listOrders` renamed `searchOrders`, same method and path.',
    edit: (doc) => {
      doc.setIn([...ORDERS, 'get', 'operationId'], 'searchOrders');
    },
  },
  'v2-added-endpoint': {
    change: '`cancelOrder`, `POST /orders/{orderId}/cancel`, added.',
    edit: (doc) => {
      doc.setIn(
        ['paths', '/orders/{orderId}/cancel'],
        doc.createNode({
          parameters: [{ $ref: '#/components/parameters/OrderId' }],
          post: {
            operationId: 'cancelOrder',
            summary: 'Cancel an open order',
            responses: {
              '200': { description: 'The cancelled order', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } },
              '404': { $ref: '#/components/responses/NotFound' },
            },
          },
        }),
      );
    },
  },
  'v2-new-field': {
    change: '`listOrders` gains an optional `currency` query parameter.',
    edit: (doc) => {
      doc.addIn(
        [...ORDERS, 'get', 'parameters'],
        doc.createNode({ name: 'currency', in: 'query', schema: { type: 'string', enum: ['GBP', 'EUR', 'USD'] }, example: 'GBP' }),
      );
    },
  },
  'v2-unbound-change': {
    change: '`deleteOrder` gains a required `reason` query parameter, and no tool is bound to `deleteOrder`.',
    edit: (doc) => {
      doc.setIn(
        [...ORDER_BY_ID, 'delete', 'parameters'],
        doc.createNode([{ name: 'reason', in: 'query', required: true, schema: { type: 'string' }, example: 'duplicate' }]),
      );
    },
    unbindTool: 'delete_order',
  },
  'v2-changelog-only': {
    change: 'Only `info.version` changes. `changelog.md` lowers the `listOrders` rate limit.',
    edit: () => undefined,
    changelog: `# Orders API changelog

## 2.0.0

- \`GET /orders\` (\`listOrders\`) is now limited to 10 requests per minute per API key, down from 100. Requests over the limit get \`429 Too Many Requests\` with a \`Retry-After\` header.
- Fixed a typo in the \`getOrder\` description.
`,
  },
};

// Keeps v1's `[a, b]` style, so a text diff against v1 shows only the change.
const FORMAT = { flowCollectionPadding: false } as const;

function withoutTool(bindingsYaml: string, tool: string): string {
  const doc = parseDocument(bindingsYaml);
  const list = doc.get('bindings');
  const index = isSeq(list) ? list.items.findIndex((item) => isMap(item) && item.get('tool') === tool) : -1;
  if (index === -1) throw new Error(`api/v1/api-bindings.yaml has no binding for ${tool}`);
  doc.deleteIn(['bindings', index]);
  return doc.toString(FORMAT);
}

function flow(doc: Document, values: readonly string[]) {
  const node = doc.createNode(values);
  node.flow = true;
  return node;
}

async function writeScenario(name: string, { change, edit, unbindTool, changelog }: Scenario, spec: string, bindingsYaml: string) {
  const doc = parseDocument(spec);
  doc.setIn(['info', 'version'], '2.0.0');
  edit(doc);
  const dir = `${API_DIR}${name}/`;
  await mkdir(dir, { recursive: true });
  await writeFile(`${dir}openapi.yaml`, doc.toString(FORMAT));
  await writeFile(`${dir}CHANGE.md`, `${change}\n`);
  if (unbindTool !== undefined) await writeFile(`${dir}api-bindings.yaml`, withoutTool(bindingsYaml, unbindTool));
  if (changelog !== undefined) await writeFile(`${dir}changelog.md`, changelog);
}

const [spec, bindingsYaml] = await Promise.all([readFile(`${API_DIR}v1/openapi.yaml`, 'utf8'), readFile(`${API_DIR}v1/api-bindings.yaml`, 'utf8')]);
await Promise.all(Object.entries(SCENARIOS).map(([name, scenario]) => writeScenario(name, scenario, spec, bindingsYaml)));

---
name: tool-schema
version: 1
description: How to fix tool-schema findings, which flag tool parameters with no description or type, and read tools with no readOnlyHint.
---

# tool-schema

A `tool-schema` finding names one tool. Each evidence item is one problem, with its `ref`:

| Evidence detail | `ref` | Fix |
|---|---|---|
| `<tool>.<param> has no description` | `<tool>.inputSchema.properties.<param>` | Describe the parameter in one line |
| `<tool>.<param> has no type` | `<tool>.inputSchema.properties.<param>` | Give the parameter the narrowest type the handler accepts |
| `<tool> has no readOnlyHint` | `<tool>.annotations` | Add `annotations: { readOnlyHint: true }` |

## Describing a parameter

- Say what the value is and its format, with an example when the format isn't obvious: `Order id, for example ord_1001`.
- Name the default and the limits when the handler has them: `Page size, 1 to 50. Defaults to 2`.
- Don't restate the parameter name, and don't describe the tool.

## Typing a parameter

- Read the handler first. Type the parameter by what it accepts, not by what the description says.
- When the handler checks the value against a fixed list, use that list: `z.enum(ORDER_STATUSES)`, not `z.string()`. Reuse the constant the handler checks against.
- Keep an optional parameter optional.
- Once the schema rejects bad input, the handler's own check is unreachable. Remove it only when the tester's test shows the schema now returns the error.

## Marking a read tool

- Add `readOnlyHint: true` only when the handler changes no state. Check the handler: a tool named `get_` that also writes is a different finding, so end with **Needs a person**.
- Keep the other annotations the tool has.

## Don't

- Rename the tool or the parameter: that breaks every client that calls it, and `tool-naming` covers names.
- Change the tool's description: other analysers cover descriptions.

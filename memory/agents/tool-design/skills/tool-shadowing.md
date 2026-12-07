---
name: tool-shadowing
version: 1
description: How to fix tool-shadowing findings, which flag a tool whose name equals or nearly equals a tool on another server agents load beside this one.
---

# tool-shadowing

A `tool-shadowing` finding names one tool. Each evidence item has `ref: neighbours.yaml` and names the other server and its tool, such as `billing-mcp exposes get_order`.

| Urgency | Means | Fix |
|---|---|---|
| `medium` | The names are the same once case, `_` and `-` are ignored | Rename the tool with the server's name as a prefix: `orders_get_order` |
| `low` | The names are one edit apart | Rename it the same way, or leave it for a person when the names mean different things |

## Renaming a tool

- Rename it in `registerTool` and everywhere the server calls it by name: tests, handlers that chain to it, `tool-snapshot.yaml`.
- Keep the description, schema and annotations as they are. Only the name changes.
- Say in your change that every client calling the old name breaks, so the PR needs a person to plan the rename with them.

## Don't

- Rename the neighbour's tool or edit `neighbours.yaml`: neither belongs to this repo.
- Add an alias that keeps the old name: agents still see two tools with the same name.

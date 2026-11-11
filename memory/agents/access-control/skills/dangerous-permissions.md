---
name: dangerous-permissions
version: 1
description: How to fix dangerous-permissions findings, which flag grants with the wildcard scope or with write tools their user never calls.
---

# dangerous-permissions

A `dangerous-permissions` finding names one grant, by user id. Each evidence item is one problem:

| Evidence | Problem | Fix |
|---|---|---|
| `source: permissions`, `ref: grants[<i>].scopes`, `tools:* covers ...` | Wildcard scope | Replace `tools:*` with one `tools:<name>` scope per tool the user called |
| `source: logs`, `ref: <user>`, `0 of <n> calls to write tools` | Write access it never uses | Remove the scopes for write tools, keep the read tools it called |

## Which tools the user called

The finding's `suggestion` lists them: `Replace tools:* with tools:get_order and tools:list_orders.` Use exactly that list, in that order. When the suggestion names no tools, the user called none, so end with **Needs a person**: only a person knows what the user should keep.

## Don't

- Keep a scope for a tool the user never called, even a read-only one.
- Add a scope the grant didn't already cover.
- Change the grant's expiry.

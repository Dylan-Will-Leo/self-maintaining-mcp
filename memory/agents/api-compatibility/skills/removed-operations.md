---
name: removed-operations
version: 1
description: How to fix removed-operations findings, which flag an operation that is in the spec snapshot but gone from the new spec.
---

# removed-operations

A `removed-operations` finding names an operation that the new spec no longer has. Its `config` evidence lists the tools bound to it. Every call those tools make to it fails now.

## Fix

1. For each bound tool, find what it uses the operation for.
2. If the tool does nothing else, remove the tool and its entry in `api-bindings.yaml`.
3. If the tool calls other operations too, remove only its use of the removed one, and drop the operation from its `operations` list.
4. If a permission or grant covers a tool you removed, hand off to `access-control` to remove it.

## Don't

- Keep a tool that can only fail.
- Point the tool at a different operation unless the spec shows it does the same thing. That's a `renamed-operations` finding, not this one.

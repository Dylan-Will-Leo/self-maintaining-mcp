---
name: deprecated-operations
version: 1
description: How to fix deprecated-operations findings, which flag an operation newly marked deprecated, with any sunset date.
---

# deprecated-operations

A `deprecated-operations` finding names an operation the new spec marks `deprecated`, with its sunset date from `x-sunset` when there is one. The operation still works until then.

## Fix

1. If the spec names a replacement, move the bound tools to it and update `api-bindings.yaml`. Keep each tool's name.
2. If it doesn't, keep the binding and add to each bound tool's description that it stops working on the sunset date, so agents prefer other tools.

## Don't

- Remove the tool before the sunset date: it still works.
- Guess a replacement. If one is needed and the spec names none, end with needs a person.

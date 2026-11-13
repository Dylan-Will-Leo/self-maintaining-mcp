---
name: spec-drift
version: 1
description: How to fix spec-drift findings, which flag probe responses whose status or shape the newest spec doesn't describe.
---

# spec-drift

A `spec-drift` finding names an operation whose real responses differ from its spec: a missing field, an extra field, a changed type or an undocumented status. Its evidence is a probe result.

## Fix

Make the bound tools handle what the API really returns:

- **Missing field:** treat it as optional where the tool reads it.
- **Changed type:** accept both types until the spec catches up.
- **Undocumented status:** handle it like the closest documented error.

Never change the spec to match. Say in your change that the API's owner should fix the spec.

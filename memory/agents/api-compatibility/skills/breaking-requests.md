---
name: breaking-requests
version: 1
description: How to fix breaking-requests findings, which flag a parameter or request body field that was removed, became required, changed type or lost an enum value.
---

# breaking-requests

A `breaking-requests` finding names one operation. Its `spec` evidence points at the changed parameter or body field, with the old and new value. Its `config` evidence lists the tools that call the operation.

## Fix

- **Newly required:** add the field to each tool's input schema as required, with a `.describe()` saying what it is, and pass it through to the call.
- **Removed:** stop sending it, and remove it from the tool's input schema when nothing else uses it.
- **Changed type:** change the tool's input schema to the new type, and convert where the tool builds the request.
- **Enum value removed:** drop the value from the tool's enum, so an agent can't send it.

## Say who breaks

A new required argument breaks agents that call the tool without it. Say so in your change.

## Don't

- Invent a default for a newly required field. If no safe default exists, the agent must pass it.

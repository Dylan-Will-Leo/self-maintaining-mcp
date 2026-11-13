---
name: breaking-responses
version: 1
description: How to fix breaking-responses findings, which flag a response field that was removed or changed type, a removed response status, or a new response enum value.
---

# breaking-responses

A `breaking-responses` finding names one operation. Its `spec` evidence points at the changed part of the response. The tools bound to the operation read that response.

## Fix

- **Field removed:** stop reading it. Remove it from the tool's output schema and its description, or say where the value now comes from.
- **Changed type:** change the tool's output schema and any code that reads the field to the new type.
- **Enum value added:** add the value to the tool's output enum, so the tool doesn't reject or mislabel it.
- **Status removed:** remove the tool's handling of that status.

## Don't

- Fill a removed field with a made-up value.

---
name: new-fields
version: 1
description: How to fix new-fields findings, which flag new optional parameters, request fields, response fields or request enum values on bound operations, and removed response enum values.
---

# new-fields

A `new-fields` finding names one operation that tools already call. Its `spec` evidence points at each new field, or at a response enum value the API no longer returns.

## Fix

- **New optional parameter or request field:** add it to the bound tool's input schema as optional, with its type, any enum, and a `.describe()`. Pass it through to the call.
- **New request enum value:** add it to the tool's enum.
- **New response field:** return it from the tool when agents would use it. Say so in the tool's description.
- **Response enum value removed:** drop it from the tool's enum and description, so agents stop expecting it.

## Don't

- Make a new field required in the tool. The API made it optional.
- Rename the tool, or change its other arguments.

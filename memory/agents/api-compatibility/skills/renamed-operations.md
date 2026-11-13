---
name: renamed-operations
version: 1
description: How to fix renamed-operations findings, which flag an operation whose operationId changed, that moved to a new method or path, or a removed operation that may have been renamed.
---

# renamed-operations

A `renamed-operations` finding names the operation by its old `operationId`. Its `spec` evidence shows the change: an old and new id, or an old and new method and path.

## Fix

- **Renamed:** change the operation's id in `api-bindings.yaml` and in any client code that names it. Keep the tool's name.
- **Moved to a new path or method:** change where the tool sends its request. Keep the binding: the id is the same.
- **A candidate, with confidence below 1:** check that the added operation does the same thing before you repoint anything. If you can't tell, end with needs a person.

## Don't

- Rename the tool. Agents call it by name.

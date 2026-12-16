---
name: undocumented-operations
version: 1
description: How to handle undocumented-operations findings, which list method and path pairs the API serves in gateway traffic but no spec operation matches.
---

# undocumented-operations

An `undocumented-operations` finding names a method and path, such as `GET /orders/{}/history`, that answered calls in the API's gateway logs while no operation in the spec matches it. Its `traffic` evidence gives the call count, the calls per status and the first and last hour seen. A model finding on the same target says what the endpoint likely does and which tool could cover it.

## Fix

The endpoint needs the spec first. Its parameters, response and errors are unknown, and it can change without notice.

1. End with needs a person: the API's owner should document the endpoint.
2. Name the tool that should cover it once documented, from the model finding, so the follow-up is ready.

## Don't

- Call an undocumented endpoint from a tool, or bind it in `api-bindings.yaml`.
- Add an operation for it to `api-snapshot.yaml` or any spec in the repo.

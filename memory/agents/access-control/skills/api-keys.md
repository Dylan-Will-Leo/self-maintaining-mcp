---
name: api-keys
version: 1
description: How to fix api-keys findings, which flag API keys accepted in the query string or keys that never expire or live too long.
---

# api-keys

An `api-keys` finding names one key under `auth` in `server.yaml`. Its evidence has `source: config` and `ref: server.yaml auth.<key>`.

| Target | Fix | Who it affects |
|---|---|---|
| `auth.keysInQuery` | Set `keysInQuery: false` | A client that sends its key in the query string must move it to the `Authorization` header before merging |
| `auth.maxKeyAgeDays` | Set `maxKeyAgeDays: 90`, or lower an existing value to 90 | Keys older than the new limit stop working once merged, so they are rotated first |

## Don't

- Raise `maxKeyAgeDays`, or set it above 90.
- Remove the `auth` block or change `kind`.
- Write a key, even a fake one.

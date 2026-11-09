---
name: expired-permissions
version: 1
description: How to fix expired-permissions findings, which flag grants in permissions.yaml whose expiry has passed.
---

# expired-permissions

An `expired-permissions` finding names one grant, by user id. Its evidence has `source: permissions`, `ref: grants[<i>].expires` and `detail: expired <date>`.

## Fix

- Remove the whole grant: the `- userId:` entry and every line under it.
- Keep the other grants and their order.

## Don't

- Extend the expiry, remove it, or give the user a new grant. Renewing access is a person's decision, made when they grant it again.
- Remove a different grant for the same user that hasn't expired.

## Say who loses access

Name the user and the tools the grant covered, and say that a person must grant them again, with a new expiry, if the user still needs them.

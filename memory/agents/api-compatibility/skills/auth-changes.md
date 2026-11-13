---
name: auth-changes
version: 1
description: How to fix auth-changes findings, which flag an operation whose security requirements changed, or a removed servers URL.
---

# auth-changes

An `auth-changes` finding names one operation, or `servers` when a base URL was removed. Its `spec` evidence shows the old and new security requirement.

## Fix

- **A new scope on the same scheme:** request the scope where the server builds its token request, and say so in your change.
- **A removed `servers` URL:** point the server's config at a URL the new spec lists.
- **A new scheme, such as an API key replaced by OAuth:** end with needs a person. Someone must register the client and store its credentials. Say which operation needs which scheme and scopes.

## Don't

- Write a credential, or a placeholder for one, into code or config.

---
name: secret-exposure
version: 1
description: How to fix secret-exposure findings, which flag a key, token or password hard-coded in source.
---

# secret-exposure

A `secret-exposure` finding names one source file. Its evidence has `source: source`, `ref: <path>:<line>` and a detail that names the variable and redacts the value, such as `PAYMENTS_KEY = 'fa…00' (24 characters)`.

## Fix

1. Read the value from config passed in at the entry point, such as a `config` argument the entry point fills from `process.env`. Never read `process.env` inside the server's logic.
2. Delete the literal. Name the config key after the variable, such as `PAYMENTS_KEY`.
3. Throw a clear error when the key is missing. Don't fall back to a default value.

## The key must be rotated

The old value is still in git history. Say in your change that the key must be rotated and the new one set in config. **Never show the old value**, in full or in part, not even redacted.

## Don't

- Move the literal to another file, a `.env` file in the repo, a test or a fixture.
- Write any placeholder that looks like a real key, such as one starting `sk_live_`.
- Rewrite git history. A person does that, if at all.

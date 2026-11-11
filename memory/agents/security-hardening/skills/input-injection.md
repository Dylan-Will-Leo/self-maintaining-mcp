---
name: input-injection
version: 1
description: How to fix input-injection findings, which flag a tool argument that reaches a shell command, query or file path unvalidated.
---

# input-injection

An `input-injection` finding names one tool. Its evidence has `source: source` and `ref: <path>:<line>`, the line where the argument reaches a sink, such as a shell command or a file path.

## Fix

1. Constrain the argument in the tool's input schema to the values it needs, for example `z.string().regex(/^[\w-]+$/).max(100)`, or `z.enum([...])` when the values are known. Say in its `.describe()` what it accepts.
2. Pass the argument as its own argument, never inside a command string: `['tar', '-czf', path]`, not `` `tar -czf ${path}` ``. For SQL, use a parameter.

Do both. The schema stops bad input at the edge, and the argument list stops it reaching a shell.

## Say who breaks

Say in your change which inputs the tool now rejects, such as names with spaces or dots, so a person can check the clients first.

## Don't

- Escape or strip characters by hand. Reject the input instead.
- Only add `.min(1)`: a non-empty string is still any string.
- Change the tool's name or its other arguments.

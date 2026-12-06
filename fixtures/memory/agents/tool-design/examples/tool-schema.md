---
name: tool-design example for tool-schema
version: 2
description: "fix(get_order): tool-schema"
analyser: tool-schema
sources:
  - 0123456789abcdef
---

A change people merged with no review comments, for `tool-schema` findings.

## Commit message

```text
fix(get_order): tool-schema

Findings:
- get_order's id parameter has no description (finding-0001)
Specialist: tool-design
```

## Diff

```diff
diff --git a/src/server.ts b/src/server.ts
--- a/src/server.ts
+++ b/src/server.ts
@@ -10,1 +10,1 @@
-    inputSchema: { id: z.string() },
+    inputSchema: { id: z.string().describe('The order id, as ord_ followed by 8 digits') },
```

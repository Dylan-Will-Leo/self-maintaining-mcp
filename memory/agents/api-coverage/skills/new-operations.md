---
name: new-operations
version: 1
description: How to fix new-operations findings, which list operations added to the API since the spec snapshot.
---

# new-operations

A `new-operations` finding names one operation the new spec adds. Its `spec` evidence points at the operation. No tool calls it yet.

## Fix

1. Decide what task the operation serves. If an existing tool does that task, extend it to call the operation.
2. Otherwise add one tool for the task, named for what an agent wants to do, not for the endpoint: `cancel_order`, not `post_orders_cancel`.
3. Give it a description, a typed and described parameter for each input, and the right hint: `readOnlyHint` for a read, `destructiveHint` for a delete.
4. Return the same shape the server's other tools return for the same thing, such as `{ order }`.
5. Bind the tool to the operation in `api-bindings.yaml`.

## Don't

- Add one tool per endpoint by reflex. Agents pick tools by task.
- Expose an operation that changes money or deletes data without saying so in the description.

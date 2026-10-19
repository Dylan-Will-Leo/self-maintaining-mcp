# Self-Maintaining-MCP

**Self-maintaining agent interfaces for APIs.**

A team of AI agents that maintain, improve and optimise MCP servers and integrate API changes.

## The problem

AI agents are now a big part of your developer audience. On one large docs platform, [45% of requests come from AI agents](https://www.mintlify.com/blog/state-of-ai) like Claude Code and Cursor. Most APIs were still designed for humans:

- **You can't see how agents do.** Your MCP server (often generated one tool per endpoint) may work fine for humans while agents pick the wrong tool, retry, or give up, and nothing in your dashboards shows it.
- **Agents need different tools.** They succeed with a few task-shaped tools (`create_refund(order_id)`), not 40 raw endpoints, but nobody has time to design and maintain those.
- **Your changes break your customers.** When you ship an API change, your customers' code and agent setups break until someone reads the changelog.

## Why task-specific tools

Agents do better with a few tools shaped around real tasks than with one tool per endpoint: fewer calls, fewer tokens, fewer wrong choices. Anthropic's [tool-writing guidance](https://www.anthropic.com/engineering/writing-tools-for-agents) says the same. The catch is that they need upkeep every time your API changes.

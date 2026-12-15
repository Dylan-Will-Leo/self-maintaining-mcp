# Security

## The code factory runs model-written code

`factory` asks models to write tests and change an MCP server's code, then runs `npm test`, `npm run lint` and `npm run typecheck` on the result. Treat that code as untrusted: a prompt injection in the server's code, its docs or a finding can steer the model.

### Safeguards

- Work happens in a git worktree on a new branch. A dirty working tree is refused, and the current branch is never touched.
- Models only get the workspace tools in `src/code-factory/tools.ts`: reading, searching and patching files inside the worktree, never `.git/`, and the three checks above.
- Checks and the process tool lister start with an allowlisted environment, `ALLOWED_CHILD_ENV` in `src/code-factory/child-env.ts`: `PATH`, `HOME`, the user and shell names and `NODE_ENV=test`. `OPENROUTER_API_KEY`, `GITHUB_TOKEN` and every other variable stay out.
- PRs open as drafts. The GitHub client has no merge, approve or delete method.

### What they don't stop

- **Network access.** A check can make any request the machine can.
- **Reading files outside the worktree.** A check runs as your user and can read anything you can, such as `~/.npmrc`, `~/.ssh` or a `.env` file.
- **Writing files outside the worktree**, for the same reason.

Run `factory` only on a machine and account where that's acceptable, such as a CI runner or a container without your credentials.

## Report a vulnerability

Use GitHub's private vulnerability reporting: **Security**, then **Report a vulnerability**, on this repository. Don't open a public issue.

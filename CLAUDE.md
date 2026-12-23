# CLAUDE.md

@AGENTS.md

<!-- Claude Code reads this file. The shared rules live in AGENTS.md so other coding tools can use them too. Put only Claude-specific notes below. -->

## Before you start a task

1. Find the requirement in `docs/frd.md` (IDs such as O1, F2, R5, P3). It says what must be true.
2. Read the matching part of `docs/specs.md`. It says how, and lists known faults in the code (B1, B2...).
3. Check `docs/plan.md` for the due date and owner.

If these disagree with older design documents, these win. If a line is marked `[GUESS]`, ask before building on it.

## While you work

- Plan first when a change touches order status, sign-in, permissions, the database schema or signatures.
- Never run `seed:reset`, a migration or `test:e2e` until you have checked which database the environment points to. See "Database safety" in AGENTS.md.
- Run `npx prettier --write <files you changed>` before you finish (config: `.prettierrc.json`). Do not run `npm run format` on the whole repo unless asked.
- Finish with `npm run typecheck`, `npm test` and the e2e tests for the flow you changed. Report any that you could not run.

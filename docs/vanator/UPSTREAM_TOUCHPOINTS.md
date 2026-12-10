# Upstream touchpoints

Every edit our fork makes to an **existing upstream file** is listed here, so each upstream sync knows where conflicts can appear. New files under `apps/*/src/vanator/`, `apps/server/src/mcp/toolkits/desktop/`, `packages/vanator-*` and `docs/vanator/` are ours and are not listed.

Fork base: `pingdotgg/t3code` `main` @ `d6af543d` (v0.1.15, 2026-12-08).
Remotes: `upstream` = https://github.com/pingdotgg/t3code.git. The GitHub remote for our fork is pending owner approval.

| Upstream file | Slice | Why | Size of change |
|---|---|---|---|
| _(none yet)_ | | | |

## Sync procedure (proposed)

1. `git fetch upstream`
2. `git switch -c upstream-sync/<yyyy-mm-dd> main`
3. `git merge upstream/main` and resolve conflicts using this table.
4. Re-run the slice tests for every row touched, plus the C1 baseline checklist.
5. Owner approves the merge into `main`.

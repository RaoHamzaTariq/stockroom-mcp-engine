# Architecture rules

## Layout

| Folder | Holds |
| --- | --- |
| `src/auth/` | Sign-in, tenant and role checks |
| `src/db/` | The only database access |
| `src/tools/` | Tool registration and input validation |
| `src/workers/` | Queue consumer, Workflow, Durable Objects |
| `widgets/<name>/` | `index.html` and `App.tsx` |
| `widgets/shared/` | `styles.css` (Electric Lime and Zinc) |

## Rules

Checked by `scripts/check-architecture.mjs`:

1. Only `src/db/` imports `pg`.
2. No tool input accepts a company or user ID.
3. Widgets never import from `src/`.
4. `src/db/` never imports from `src/tools/` or `src/workers/`.

Checked by tests and review:

5. Every tool checks the caller's role on the server.
6. Every business query runs inside a company-scoped transaction.
7. Destructive actions require confirmation and write an audit row.

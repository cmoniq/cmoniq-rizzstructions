# acme-api Rules

- Run `npm test` after every change under `services/acme-api/`.
- Return structured JSON error bodies (`{ error, field, remediation }`) for every 4xx response.
- Keep schema migrations backwards-compatible and reversible.

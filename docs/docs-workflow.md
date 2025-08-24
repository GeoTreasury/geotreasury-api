# Documentation Maintenance Workflow

## Purpose
Keep `docs/openapi.yaml`, `docs/merchant-api.md`, and examples in sync with code changes.

## When You Change an Endpoint
- Update handler and validation in `src/`.
- Update `docs/openapi.yaml` path, parameters, request/response schemas.
- Update examples in `docs/merchant-api.md` and `docs/integration-guide.md` if needed.
- If headers change, ensure verification examples are updated.

## PR Checklist
- [ ] Updated `docs/openapi.yaml`
- [ ] Updated `docs/merchant-api.md` (and integration guide if applicable)
- [ ] Build succeeds: `npm run build`
- [ ] Unit tests pass: `npm run test`
- [ ] Security docs updated if new headers/secrets introduced (`docs/security.md`)

## Suggested CI (optional)
- Validate OpenAPI with a linter (e.g., Spectral) if available.
- Run `npm run build` and `npm run test`.

## Versioning
- Reflect breaking API changes in release notes and bump version accordingly.

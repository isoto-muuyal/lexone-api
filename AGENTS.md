# Node API — agent guide

Read the workspace [`../../AGENTS.md`](../../AGENTS.md) and repository [`../AGENTS.md`](../AGENTS.md) first.

## References

- API contracts: [`../Endpoints.md`](../Endpoints.md)
- Shared implemented flows: [`../../docs/architecture/implemented-flows.md`](../../docs/architecture/implemented-flows.md)
- AI lawyer agent architecture: [`../../docs/architecture/ai-lawyer-agent.md`](../../docs/architecture/ai-lawyer-agent.md)
- Infrastructure/deployment: [`../INFRA.md`](../INFRA.md)
- Active work queue: [GitHub Project #6](https://github.com/users/isoto-muuyal/projects/6)

This project is the Express + Mongoose API. Routes are under `src/routes/`, controllers under `src/controllers/`, and schemas under `src/models/`. When changing an API contract, update `../Endpoints.md` and keep web, Android, and iOS consumers in sync. Verify behavior in source; future proposals in shared architecture docs do not imply that their services exist.

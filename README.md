# Trstprep

Trstprep is an exam-preparation platform for SSC, Railway, and other competitive exams. The monorepo uses pnpm workspaces and Turborepo to run a learner site, an admin panel, and a shared Express API.

## Repository layout

```text
apps/
  frontend/          Learner site (React and Vite)
  admin-panel/       Admin site (React and Vite)
  backend/           Express API and BullMQ workers
packages/
  shared-config/     Shared API client, configuration, and utilities
  shared-hooks/      Shared React hooks and UI helpers
scripts/             Reusable development, maintenance, and import commands
tests/               End-to-end and k6 load tests
deploy/              Deployment scripts, Nginx, and monitoring configuration
docs/
  admin-panel/       AI setup, integration design, and the admin audit report
content-pipeline/    Exam source material and import working files
graphify-out/        Local repository knowledge graph
Dev Files/           Git-ignored workspace for temporary checks and reports
```

- Learner pages live in [`apps/frontend/src/pages/`](apps/frontend/src/pages/). Admin features live in [`apps/admin-panel/src/features/admin/`](apps/admin-panel/src/features/admin/).
- Both browser apps call the same API. The backend starts from [`apps/backend/src/app-port5001.js`](apps/backend/src/app-port5001.js). Feature logic lives in `src/modules/`, and database migrations live in `src/infrastructure/database/migrations/` under the backend.
- PostgreSQL (Supabase) stores application data. Redis supports BullMQ queues and Socket.IO. The backend also integrates with OpenRouter for AI and Razorpay for payments.

### Local development files

Every AI agent puts one-off scripts, sample inputs, logs, screenshots, and generated check reports in the root `Dev Files/` directory. Create it as needed and quote paths containing the space. The directory stays local. Git ignores it, and the pre-commit hook rejects files staged inside it. Keep reusable commands in [`scripts/`](scripts/README.md) and maintained documentation in [`docs/`](docs/). [Agent rules](AGENTS.md#temporary-files-for-ai-agents)

## Local setup

1. Install Node.js 22 or later and use the workspace’s pinned pnpm version, `11.29.1`. Run `pnpm install` at the repository root.
2. Create a local `.env` for each app using its `.env.example`. The following PowerShell commands are for a fresh checkout.

   ```powershell
   Copy-Item apps/backend/.env.example apps/backend/.env
   Copy-Item apps/frontend/.env.example apps/frontend/.env
   Copy-Item apps/admin-panel/.env.example apps/admin-panel/.env
   ```

3. Add a PostgreSQL `DATABASE_URL` and a strong `JWT_SECRET` to `apps/backend/.env`. Set a separate `JWT_REFRESH_SECRET` and configure the local browser origins.

   ```env
   FRONTEND_URL=http://localhost:3000
   ADMIN_PANEL_URL=http://localhost:3002
   ```

   Set `DATABASE_READ_URL` if you use a read replica and `REDIS_URL` when working with queues or the Redis-backed Socket.IO adapter. The backend example lists storage, email, payment, and AI settings. Keep `ADMIN_API_KEY` and other secrets in the backend environment. Vite exposes `VITE_` variables to the browser. [Backend environment example](apps/backend/.env.example)

4. Set `VITE_API_URL=/api` and `VITE_BACKEND_URL=http://localhost:5001` in both browser app environments to use the local Vite proxy. [Learner environment example](apps/frontend/.env.example) · [Admin environment example](apps/admin-panel/.env.example)

5. Run `pnpm dev` from the repository root to start the apps in order.

| App            | Local URL                          |
| -------------- | ---------------------------------- |
| Learner site   | `http://localhost:3000`            |
| Admin panel    | `http://localhost:3002`            |
| Backend health | `http://localhost:5001/api/health` |

### Run an individual app or worker

```bash
pnpm run dev:backend
pnpm run dev:frontend
pnpm run dev:admin
pnpm --filter trstprep-backend run worker:dev
```

Start the backend before launching either browser app on its own. `pnpm run dev:turbo` starts the apps through Turborepo.

### Python tools

Use Python 3.11 or later and `uv` for PDF extraction and document processing. Install the locked dependencies and run the extractor from the repository root.

```bash
uv sync --locked
pnpm run ai:extract /path/to/input.pdf
```

## Build and verify

| Command                  | Purpose                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------ |
| `pnpm build`             | Build the applications.                                                                                |
| `pnpm run build:all`     | Run all Turborepo build tasks.                                                                         |
| `pnpm test`              | Run workspace tests through Turborepo. The API uses Jest, and both browser apps use Vitest.            |
| `pnpm lint`              | Lint the workspaces.                                                                                   |
| `pnpm format`            | Format supported source and documentation files.                                                       |
| `pnpm run load-test:api` | Run the API load test with k6. Auth and real-time tests use `load-test:auth` and `load-test:realtime`. |

The end-to-end runner writes its JSON report to `Dev Files/audits/e2e-report.json` when invoked with `node tests/e2e/runner.js --all --json`. [End-to-end runner](tests/e2e/runner.js) · [Load testing](tests/load/README.md)

Run `node scripts/run-database-audit.js` before migrations or schema changes. Use a local development database for routine setup and testing. See the security remediation guide for the history of exposed credentials and the rotation runbook. [Maintenance scripts](scripts/README.md) · [Security remediation](docs/SECURITY_AI_REMEDIATION.md)

## Documentation

- System topology, deployment, exam lifecycle, and Practice Lab. [System architecture](docs/SYSTEM_ARCHITECTURE.md)
- API endpoints, database maintenance, and environment details. [API index](apps/backend/src/api/routes/API_ENDPOINTS.md) · [Database guide](apps/backend/src/infrastructure/database/README.md)
- Admin AI onboarding, design, and audit records. [AI setup](docs/admin-panel/AI_INFRASTRUCTURE_SETUP.md) · [AI architecture](docs/admin-panel/AI_INTEGRATION_ARCHITECTURE.md) · [Admin audit report](docs/admin-panel/SECURITY_AUDIT_REPORT.json)
- Contributor conventions and historical changes. [Contributing and changelog](docs/CONTRIBUTING_AND_CHANGELOG.md) · [Engineering audit log](docs/AUDIT.md)
- Architecture walkthrough and interactive map. [Repository guide](docs/REPO_BRAIN.md) · [Interactive map](docs/REPO_BRAIN.html)
- Node Engine research and forward-looking design. [Research roadmap](docs/vision/NODE_ENGINE_V4-V6.md)
- Container deployment and logging. [Compose configuration](docker-compose.yml) · [Logging setup](deploy/logging.md)

Consult `graphify-out/GRAPH_REPORT.md` when the local graph is available. Run `graphify query "<question>"` to trace code relationships and `graphify update .` to refresh the code index.

## License

Trstprep's original software source code and associated software documentation are licensed under the [MIT License](LICENSE).

This license does not grant rights to third-party materials, including exam papers, question banks, answer keys, explanations, imported datasets, images, or other educational content for which the project does not own or have authority to sublicense the copyright. Such materials remain subject to their respective rights and applicable terms. The `content-pipeline/` source materials and import data are not automatically covered by the software license. Original software tools in that directory remain covered by MIT unless otherwise noted.

Third-party dependencies and separately licensed files retain their respective licenses and notices. The MIT License does not grant trademark rights in the Trstprep name or logos.

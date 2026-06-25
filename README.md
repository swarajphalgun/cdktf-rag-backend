# CDKTF Azure RAG Backend

![CI](https://github.com/OWNER/REPO/actions/workflows/ci.yml/badge.svg)
![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)
![License](https://img.shields.io/badge/license-MIT-blue)

A production backend for analyzing CDKTF (CDK for Terraform) Azure repositories. It indexes a GitHub repo into a vector store, answers natural-language questions about the infrastructure (RAG), detects drift between the code and what's actually deployed in Azure, and generates client-facing reports.

## What it does

1. **Index** — fetches a repo from GitHub (pinned to a commit SHA), uses Claude to extract a structured resource inventory, chunks + embeds the code with Voyage, and stores everything in Postgres/pgvector.
2. **Query** — retrieves the most relevant chunks for a question via cosine similarity and answers with Claude, grounded in the retrieved context plus the structured inventory.
3. **Drift** — lists live Azure resources via the ARM SDK, matches them against the code inventory, and classifies each resource as `deployed`, `pending`, `drifted`, or `orphaned`. Claude reasons about config-level drift on matched pairs.
4. **Report** — produces a markdown client report tuned by focus area and audience, incorporating the latest drift run.

## Architecture

```
GitHub ──┐
         ├─► Indexer ──► Claude (extract inventory)
         │              └► Voyage (embed chunks) ──► Postgres + pgvector
         │
Question ─► RAG retriever ─► pgvector (top-k) ─► Claude (answer)
         │
Azure ARM ─► Drift detector ─► match vs inventory ─► Claude (config drift) ─► Postgres
         │
         └─► Report generator ─► Claude (markdown report)
```

## Stack

- Node.js 20 + Express
- PostgreSQL 16 + pgvector (HNSW cosine index)
- Anthropic SDK (`claude-sonnet-4-6`) for extraction, querying, drift reasoning, reports
- Voyage AI (`voyage-code-3`) for code embeddings — swap in `src/services/embeddings.js`
- Azure ARM SDK (`@azure/arm-resources`, `@azure/identity`) for live resource enumeration

## Setup

> For a full local-and-Azure runbook (provisioning, app settings, TLS), see [DEPLOY.md](DEPLOY.md).

```bash
cp .env.example .env       # fill in keys
docker compose up          # starts pgvector + api, runs migrations
# or, locally:
npm install
npm run migrate
npm run dev
```

### Azure service principal

Drift detection needs a read-only SP:

```bash
az ad sp create-for-rbac --name cdktf-rag-reader \
  --role Reader \
  --scopes /subscriptions/<SUBSCRIPTION_ID>
```

Put the resulting `appId`, `password`, and `tenant` into `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID`.

## API

| Method | Path | Purpose |
|--------|------|---------|
| `GET`  | `/health` | liveness + config status |
| `GET`  | `/api/repos` | list indexed repos |
| `POST` | `/api/index` | index/re-index a repo (streams NDJSON progress) |
| `POST` | `/api/repos/:id/query` | ask a question (RAG) |
| `GET`  | `/api/repos/:id/resources` | deterministic resource list |
| `POST` | `/api/repos/:id/drift` | run drift detection |
| `GET`  | `/api/repos/:id/drift` | latest drift run |
| `POST` | `/api/repos/:id/report` | generate client report |

### Index a repo

```bash
curl -N -X POST http://localhost:4000/api/index \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://github.com/org/cdktf-azure","branch":"main"}'
```

### Ask a question

```bash
curl -X POST http://localhost:4000/api/repos/1/query \
  -H 'Content-Type: application/json' \
  -d '{"question":"What VNETs and subnets are defined, and which are deployed?"}'
```

### Run drift

```bash
curl -X POST http://localhost:4000/api/repos/1/drift
```

## Wiring the UI

Use `apiClient.js` from your existing React/HTML frontend — it mirrors the tabs you already have (index with live progress, query, drift, report). Set `VITE_API_URL` to your backend.

## Notes & next steps

- **Embeddings provider** is isolated in `src/services/embeddings.js`. To use OpenAI or a local model, change that one file; set `EMBEDDING_DIM` and the `VECTOR(n)` column in `schema.sql` to match.
- **Large repos**: the GitHub fetcher caps at 200 files / 200KB each, and the extractor batches code to stay within context. Tune in `github.js` / `indexer.js`.
- **Auth**: add an auth middleware before `/api` for multi-tenant use; secrets currently come from env, not per-request.
- **Drift matching** is intentionally loose (CDKTF appends hashes to deployed names). Tighten `looseMatch` in `drift.js` if your naming is deterministic.
- **Incremental indexing**: currently re-index replaces the whole repo. For large repos, diff by commit SHA and only re-embed changed files.

## License

MIT — see [LICENSE](LICENSE).

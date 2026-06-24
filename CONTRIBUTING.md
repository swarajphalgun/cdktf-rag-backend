# Contributing

Thanks for your interest in improving the CDKTF Azure RAG backend.

## Development setup

```bash
cp .env.example .env        # fill in API keys
docker compose up db        # start pgvector
npm install
npm run migrate
npm run dev                 # auto-restarts on change
```

## Project layout

```
src/
  config.js            env-backed config
  index.js             express entry
  db/                  pool, schema, migrations
  routes/api.js        HTTP surface
  services/
    github.js          repo fetch (pinned to commit SHA)
    indexer.js         extract inventory + chunk + embed + persist
    embeddings.js      Voyage embeddings (swap provider here)
    anthropic.js       Claude wrapper (text + JSON helpers)
    rag.js             retrieval + grounded answering
    azure.js           live ARM resource enumeration
    drift.js           code-vs-cloud comparison
    report.js          client report generation
  utils/chunker.js     code chunking
```

## Conventions

- ES modules throughout (`"type": "module"`).
- Two-space indent, LF line endings (enforced by `.editorconfig`).
- Keep provider integrations isolated behind a single service file so they
  can be swapped (e.g. embeddings, the Azure SDK surface).
- Every new source file must pass `node --check` — CI runs this on all of `src`.

## Before opening a PR

1. `for f in $(find src -name "*.js"); do node --check "$f"; done`
2. `npm run migrate` against a fresh database succeeds.
3. Update the README API table if you add or change an endpoint.

## Reporting issues

Include the repo URL/branch you indexed (or a minimal CDKTF snippet),
the endpoint called, and the full error from the server log.

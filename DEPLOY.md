# Deployment

Two environments, one codebase. The only differences between local and Azure
are environment variable **values** — no code changes at deploy time.

| Setting | Local | Azure |
|---------|-------|-------|
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/cdktf_rag` | `postgresql://<user>:<pw>@<server>.postgres.database.azure.com:5432/cdktf_rag?sslmode=require` |
| `DATABASE_SSL` | `false` | `true` |
| Postgres | bundled `pgvector/pgvector` container | Azure Flexible Server (pgvector enabled) |
| Secrets | `.env` file | App Service application settings |

---

## 1. Run locally

### Docker Compose (recommended — includes pgvector + migrations)

```bash
cp .env.example .env        # fill in ANTHROPIC_API_KEY and VOYAGE_API_KEY
docker compose up
curl http://localhost:4000/health
```

`docker-compose.yml` overrides `DATABASE_URL` to the bundled container and
leaves `DATABASE_SSL` unset (off), so local needs no DB tweaks.

### Without Docker

Requires Node 20+ and a local Postgres **with the pgvector extension**
(a stock Postgres install will not have it — Docker avoids this).

```bash
cp .env.example .env        # set DATABASE_URL to your local PG, DATABASE_SSL=false
npm install
npm run migrate
npm run dev
```

### Minimum env to be useful

- `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY` — required for index + query.
- `GITHUB_TOKEN` — only for private repos.
- `AZURE_*` — only for drift detection; blank is fine otherwise
  (`/health` reports `azure:false`).

### Smoke test

```bash
# Index (streams NDJSON progress)
curl -N -X POST http://localhost:4000/api/index \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://github.com/<org>/<cdktf-repo>","branch":"main"}'

# Query (repo id comes from the index result)
curl -X POST http://localhost:4000/api/repos/1/query \
  -H 'Content-Type: application/json' \
  -d '{"question":"What Azure resources are defined and which are deployed?"}'
```

---

## 2. Deploy to Azure App Service

Run from your own terminal after `az login`. You provision a Postgres
Flexible Server (with pgvector) and a Linux Node web app, set app settings,
then deploy the code.

```bash
# ── Variables ──
RG=cdktf-rag-rg
LOCATION=eastus
APP=cdktf-rag-$RANDOM
PLAN=cdktf-rag-plan
PG=cdktf-rag-pg-$RANDOM
SUB=45974ffb-f758-45c0-9957-17d1760b92b5
PG_PASSWORD='<STRONG_PASSWORD>'

az account set --subscription $SUB
az group create -n $RG -l $LOCATION

# ── PostgreSQL Flexible Server + pgvector ──
az postgres flexible-server create \
  -g $RG -n $PG -l $LOCATION \
  --tier Burstable --sku-name Standard_B1ms \
  --storage-size 32 --version 16 \
  --admin-user pgadmin --admin-password "$PG_PASSWORD" \
  --database-name cdktf_rag --public-access 0.0.0.0
az postgres flexible-server parameter set \
  -g $RG -s $PG --name azure.extensions --value vector

# ── App Service (Linux, Node 20) ──
az appservice plan create -g $RG -n $PLAN --sku B1 --is-linux
az webapp create -g $RG -p $PLAN -n $APP --runtime "NODE:20-lts"
az webapp config set -g $RG -n $APP \
  --startup-file "npm run migrate && npm start"
```

### App settings (mirror of `.env`, with TLS on)

```bash
az webapp config appsettings set -g $RG -n $APP --settings \
  ANTHROPIC_API_KEY='sk-ant-...' \
  ANTHROPIC_MODEL='claude-sonnet-4-6' \
  VOYAGE_API_KEY='pa-...' \
  EMBEDDING_DIM='1024' \
  DATABASE_URL="postgresql://pgadmin:$PG_PASSWORD@$PG.postgres.database.azure.com:5432/cdktf_rag?sslmode=require" \
  DATABASE_SSL='true' \
  GITHUB_TOKEN='ghp_...' \
  AZURE_SUBSCRIPTION_ID='45974ffb-f758-45c0-9957-17d1760b92b5' \
  AZURE_TENANT_ID='...' \
  AZURE_CLIENT_ID='...' \
  AZURE_CLIENT_SECRET='...' \
  SCM_DO_BUILD_DURING_DEPLOYMENT='true'
```

### Deploy the code

From GitHub:

```bash
az webapp deployment source config \
  -g $RG -n $APP \
  --repo-url https://github.com/<you>/cdktf-azure-rag-backend \
  --branch main --manual-integration
```

Or zip-deploy from the project folder:

```bash
zip -r app.zip . -x "node_modules/*" ".git/*" ".env"
az webapp deploy -g $RG -n $APP --src-path app.zip --type zip
```

### Verify

```bash
curl https://$APP.azurewebsites.net/health
```

---

## Notes

- **Oryx "Couldn't detect a version for the platform 'nodejs'"**: the build
  engine looks for `package.json` at the **root of the deployed archive**. Zip
  from *inside* the project so there is no wrapper folder:
  `cd cdktf-rag-backend && zip -r ../app.zip . -x ".git/*" "node_modules/*" ".env"`.
  Verify with `unzip -l app.zip | head` — you should see `package.json` at the
  top, not `cdktf-rag-backend/package.json`. Also set
  `SCM_DO_BUILD_DURING_DEPLOYMENT=true` and `WEBSITE_NODE_DEFAULT_VERSION=~20`,
  and keep `engines.node` pinned (`"20.x"`) rather than an open range.
- **pgvector on Azure**: the extension is enabled via the `azure.extensions`
  server parameter (done above). The app's migration then runs
  `CREATE EXTENSION IF NOT EXISTS vector`.
- **Drift detection** reuses `AZURE_SUBSCRIPTION_ID`; the service principal in
  `AZURE_CLIENT_ID/SECRET` needs the **Reader** role on that subscription:
  `az ad sp create-for-rbac --role Reader --scopes /subscriptions/$SUB`.
- **SSL**: `DATABASE_SSL=true` enables TLS with `rejectUnauthorized:false`.
  To pin the Azure CA instead, set `PGSSLROOTCERT` to the cert path and switch
  `pool.js` to `rejectUnauthorized:true`.
- **Migrations on boot**: the startup command runs `npm run migrate` each
  start. Schema uses `IF NOT EXISTS`, so this is idempotent. For stricter
  control, move migration to a one-off release step and set startup to
  `npm start` only.
- **Never commit `.env`** — it is gitignored. On Azure, secrets live in app
  settings, not the repo.
```

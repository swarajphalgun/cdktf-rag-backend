import dotenv from 'dotenv';
dotenv.config();

function required(name, fallback = undefined) {
  const v = process.env[name] ?? fallback;
  if (v === undefined) {
    console.warn(`[config] ${name} is not set — features depending on it will fail.`);
  }
  return v;
}

export const config = {
  port: parseInt(process.env.PORT || '4000', 10),
  env: process.env.NODE_ENV || 'development',

  anthropic: {
    apiKey: required('ANTHROPIC_API_KEY'),
    model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6',
  },

  embeddings: {
    apiKey: required('VOYAGE_API_KEY'),
    model: process.env.VOYAGE_MODEL || 'voyage-code-3',
    dim: parseInt(process.env.EMBEDDING_DIM || '1024', 10),
  },

  databaseUrl: required('DATABASE_URL', 'postgresql://postgres:postgres@localhost:5432/cdktf_rag'),

  database: {
    // Enable TLS for managed Postgres (e.g. Azure Flexible Server). Off locally.
    ssl: String(process.env.DATABASE_SSL || '').toLowerCase() === 'true',
  },

  github: {
    token: process.env.GITHUB_TOKEN || null,
  },

  azure: {
    subscriptionId: process.env.AZURE_SUBSCRIPTION_ID,
    tenantId: process.env.AZURE_TENANT_ID,
    clientId: process.env.AZURE_CLIENT_ID,
    clientSecret: process.env.AZURE_CLIENT_SECRET,
    configured() {
      return !!(this.subscriptionId && this.tenantId && this.clientId && this.clientSecret);
    },
  },
};

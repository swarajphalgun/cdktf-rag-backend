import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { router } from './routes/api.js';
import { pool } from './db/pool.js';

const app = express();

app.use(cors());
app.use(express.json({ limit: '2mb' }));

// API index — friendly landing for anyone hitting the base URL.
app.get('/', (req, res) => {
  res.json({
    name: 'CDKTF Azure RAG backend',
    status: 'running',
    docs: 'https://github.com/<you>/cdktf-azure-rag-backend#readme',
    endpoints: [
      { method: 'GET', path: '/health', desc: 'Liveness + config status' },
      { method: 'GET', path: '/api/repos', desc: 'List indexed repositories' },
      { method: 'POST', path: '/api/index', desc: 'Index/re-index a repo (streams NDJSON progress)' },
      { method: 'POST', path: '/api/repos/:id/query', desc: 'Ask a question (RAG)' },
      { method: 'GET', path: '/api/repos/:id/resources', desc: 'Deterministic resource list' },
      { method: 'POST', path: '/api/repos/:id/drift', desc: 'Run drift detection (code vs Azure)' },
      { method: 'GET', path: '/api/repos/:id/drift', desc: 'Latest drift run' },
      { method: 'POST', path: '/api/repos/:id/report', desc: 'Generate client report' },
    ],
    note: 'Most /api routes are POST and will not respond to a browser address bar. Use curl or the frontend.',
  });
});

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', azure: config.azure.configured(), model: config.anthropic.model });
  } catch (err) {
    res.status(503).json({ status: 'degraded', error: err.message });
  }
});

app.use('/api', router);

// Unknown path -> clean JSON 404 instead of Express's default "Cannot GET /x".
app.use((req, res) => {
  res.status(404).json({ error: `No route for ${req.method} ${req.path}`, hint: 'GET / lists available endpoints.' });
});

app.listen(config.port, () => {
  console.log(`\n  CDKTF Azure RAG backend`);
  console.log(`  → http://localhost:${config.port}`);
  console.log(`  → model: ${config.anthropic.model}`);
  console.log(`  → azure drift: ${config.azure.configured() ? 'enabled' : 'not configured'}\n`);
});

process.on('SIGTERM', async () => {
  await pool.end();
  process.exit(0);
});

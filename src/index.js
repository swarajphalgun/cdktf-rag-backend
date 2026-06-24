import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { router } from './routes/api.js';
import { pool } from './db/pool.js';

const app = express();

app.use(cors());
app.use(express.json({ limit: '2mb' }));

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', azure: config.azure.configured(), model: config.anthropic.model });
  } catch (err) {
    res.status(503).json({ status: 'degraded', error: err.message });
  }
});

app.use('/api', router);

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

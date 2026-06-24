import { Router } from 'express';
import { indexRepository } from '../services/indexer.js';
import { answerQuestion } from '../services/rag.js';
import { detectDrift } from '../services/drift.js';
import { generateReport } from '../services/report.js';
import { query } from '../db/pool.js';

export const router = Router();

const wrap = (fn) => (req, res) => fn(req, res).catch((err) => {
  console.error(`[api] ${req.method} ${req.path} failed:`, err.message);
  res.status(err.status || 500).json({ error: err.message });
});

// List indexed repositories
router.get('/repos', wrap(async (req, res) => {
  const r = await query(
    `SELECT id, url, owner, name, branch, sub_path, commit_sha, summary, stacks, constructs, indexed_at,
            (SELECT count(*) FROM resources WHERE repo_id = repositories.id) AS resource_count
       FROM repositories ORDER BY indexed_at DESC`
  );
  res.json(r.rows);
}));

// Index (or re-index) a repository.
// Streams progress as newline-delimited JSON so the UI can show a live log.
router.post('/index', wrap(async (req, res) => {
  const { url, branch = 'main', subPath = null } = req.body;
  if (!url) return res.status(400).json({ error: 'url is required' });

  res.setHeader('Content-Type', 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-cache');

  const result = await indexRepository({
    url,
    branch,
    subPath,
    onProgress: (p) => res.write(JSON.stringify({ type: 'progress', ...p }) + '\n'),
  });

  res.write(JSON.stringify({ type: 'result', ...result }) + '\n');
  res.end();
}));

// Query an indexed repo (RAG). Supports multi-turn via `history`.
router.post('/repos/:id/query', wrap(async (req, res) => {
  const { question, history = [] } = req.body;
  if (!question) return res.status(400).json({ error: 'question is required' });
  const result = await answerQuestion(Number(req.params.id), question, history);
  res.json(result);
}));

// Run drift detection (code vs live Azure).
router.post('/repos/:id/drift', wrap(async (req, res) => {
  const result = await detectDrift(Number(req.params.id));
  res.json(result);
}));

// Get the latest drift run without re-running it.
router.get('/repos/:id/drift', wrap(async (req, res) => {
  const r = await query(
    'SELECT total, deployed, pending, drifted, orphaned, details, created_at FROM drift_runs WHERE repo_id = $1 ORDER BY created_at DESC LIMIT 1',
    [Number(req.params.id)]
  );
  if (r.rowCount === 0) return res.status(404).json({ error: 'No drift run found.' });
  res.json(r.rows[0]);
}));

// Generate a client report.
router.post('/repos/:id/report', wrap(async (req, res) => {
  const { focus, audience, context } = req.body;
  const report = await generateReport(Number(req.params.id), { focus, audience, context });
  res.json({ report });
}));

// List resources for a repo (deterministic, no LLM).
router.get('/repos/:id/resources', wrap(async (req, res) => {
  const r = await query(
    'SELECT logical_name, resource_type, region, resource_group, properties FROM resources WHERE repo_id = $1 ORDER BY resource_type',
    [Number(req.params.id)]
  );
  res.json(r.rows);
}));

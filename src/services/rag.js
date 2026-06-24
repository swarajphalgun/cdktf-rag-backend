import { query } from '../db/pool.js';
import { embedQuery } from './embeddings.js';
import { complete } from './anthropic.js';
import pgvector from 'pgvector/pg';

const TOP_K = 12;

/**
 * Retrieves the most relevant chunks for a question using cosine similarity
 * over the embedded chunks, scoped to a single repository.
 */
export async function retrieve(repoId, question, k = TOP_K) {
  const qVec = await embedQuery(question);
  const res = await query(
    `SELECT file_path, content, kind, 1 - (embedding <=> $1) AS score
       FROM chunks
      WHERE repo_id = $2
      ORDER BY embedding <=> $1
      LIMIT $3`,
    [pgvector.toSql(qVec), repoId, k]
  );
  return res.rows;
}

const ANSWER_SYSTEM = `You are an infrastructure consultant explaining a client's Azure environment defined in CDKTF code.
Answer using ONLY the retrieved context below. Be precise and cite resource names, types, regions, and resource
groups where relevant. If asked for a client-facing summary, write in clear plain English suitable for a
non-technical stakeholder. If the context does not contain the answer, say so plainly rather than guessing.`;

/**
 * Answers a question about an indexed repo using retrieved context plus
 * the structured resource inventory. Supports multi-turn via `history`.
 */
export async function answerQuestion(repoId, question, history = []) {
  const [chunks, repoRow, resourceRows] = await Promise.all([
    retrieve(repoId, question),
    query('SELECT summary, stacks, constructs FROM repositories WHERE id = $1', [repoId]),
    query('SELECT logical_name, resource_type, region, resource_group, properties FROM resources WHERE repo_id = $1', [repoId]),
  ]);

  if (repoRow.rowCount === 0) throw new Error('Repository not found. Index it first.');
  const repo = repoRow.rows[0];

  const context = [
    `INFRASTRUCTURE SUMMARY:\n${repo.summary || '(none)'}`,
    `STACKS: ${(repo.stacks || []).join(', ')}`,
    `RESOURCE INVENTORY (${resourceRows.rowCount} resources):\n${resourceRows.rows
      .map((r) => `- ${r.logical_name} [${r.resource_type}] region=${r.region || '?'} rg=${r.resource_group || '?'}`)
      .join('\n')}`,
    `RETRIEVED CODE/CONTEXT:\n${chunks.map((c, i) => `[${i + 1}] (${c.file_path})\n${c.content}`).join('\n\n')}`,
  ].join('\n\n');

  const messages = [
    ...history.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
    { role: 'user', content: `Context:\n${context}\n\nQuestion: ${question}` },
  ];

  const answer = await complete({ system: ANSWER_SYSTEM, messages, maxTokens: 2048 });
  return {
    answer,
    sources: chunks.map((c) => ({ file: c.file_path, kind: c.kind, score: Number(c.score.toFixed(3)) })),
  };
}

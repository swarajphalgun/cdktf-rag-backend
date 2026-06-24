import { query } from '../db/pool.js';
import { complete } from './anthropic.js';

const AUDIENCE = {
  executive: 'a non-technical executive summary in plain English',
  technical: 'a detailed technical review for engineers',
  security: 'a security and compliance assessment',
  finance: 'a cost and resource-efficiency review',
};

const FOCUS = {
  full: 'all infrastructure',
  network: 'networking and connectivity',
  security: 'security posture and access controls',
  compute: 'compute and container workloads',
  data: 'data stores and storage',
  drift: 'deployment status and configuration drift',
};

/**
 * Generates a client-facing report from the indexed inventory and the most
 * recent drift run (if any). Returns markdown text.
 */
export async function generateReport(repoId, { focus = 'full', audience = 'executive', context = '' } = {}) {
  const [repoRow, resourceRows, driftRow] = await Promise.all([
    query('SELECT name, summary, stacks FROM repositories WHERE id = $1', [repoId]),
    query('SELECT logical_name, resource_type, region, resource_group FROM resources WHERE repo_id = $1', [repoId]),
    query('SELECT total, deployed, pending, drifted, orphaned, details FROM drift_runs WHERE repo_id = $1 ORDER BY created_at DESC LIMIT 1', [repoId]),
  ]);

  if (repoRow.rowCount === 0) throw new Error('Repository not found.');
  const repo = repoRow.rows[0];
  const drift = driftRow.rows[0];

  const system = `You are a cloud infrastructure consultant writing a client-facing report. Write ${AUDIENCE[audience] || AUDIENCE.executive},
focused on ${FOCUS[focus] || FOCUS.full}. Use clear markdown with sections. Be specific with resource names and counts.
Structure: Executive Summary, Key Components, Deployment Status, Risks & Recommendations, Next Steps.`;

  const driftBlock = drift
    ? `DEPLOYMENT STATUS (from latest drift run):
- ${drift.deployed} deployed, ${drift.pending} pending deployment, ${drift.drifted} drifted, ${drift.orphaned} orphaned (total ${drift.total})
- Detail: ${JSON.stringify(drift.details)}`
    : 'DEPLOYMENT STATUS: no drift run has been performed yet.';

  const userContent = `Repository: ${repo.name}
Infrastructure summary: ${repo.summary || '(none)'}
Stacks: ${(repo.stacks || []).join(', ')}
Resource inventory (${resourceRows.rowCount}):
${resourceRows.rows.map((r) => `- ${r.logical_name} [${r.resource_type}] ${r.region || ''} ${r.resource_group || ''}`).join('\n')}

${driftBlock}

Additional client context: ${context || 'None'}`;

  return complete({
    system,
    messages: [{ role: 'user', content: userContent }],
    maxTokens: 3000,
  });
}

import { withTransaction, query } from '../db/pool.js';
import { fetchRepo } from './github.js';
import { embed } from './embeddings.js';
import { completeJSON } from './anthropic.js';
import { chunkRepo } from '../utils/chunker.js';
import pgvector from 'pgvector/pg';

const EXTRACT_SYSTEM = `You are a cloud infrastructure expert specializing in CDKTF (CDK for Terraform) targeting Azure.
You will be given concatenated source files from a repository. Extract a structured inventory of the Azure
infrastructure they define. Be precise: use real Terraform azurerm resource type names (e.g. azurerm_virtual_network,
azurerm_kubernetes_cluster, azurerm_storage_account). Infer region and resource group from the code where possible.

Return JSON with exactly these keys:
{
  "summary": "one paragraph plain-English description of what this infrastructure does",
  "stacks": ["StackClassName", ...],
  "constructs": ["ReusableConstructName", ...],
  "resources": [
    { "logicalName": "...", "resourceType": "azurerm_...", "region": "...", "resourceGroup": "...", "properties": { } }
  ]
}`;

/**
 * Splits the repo's code into multiple model calls if it's large, then
 * merges the extracted inventories. Keeps each call within a safe context size.
 */
async function extractInventory(files) {
  const MAX_CHARS_PER_CALL = 60_000;
  const batches = [];
  let current = '';
  for (const f of files) {
    const piece = `\n\n// ===== FILE: ${f.path} =====\n${f.content}`;
    if (current.length + piece.length > MAX_CHARS_PER_CALL && current) {
      batches.push(current);
      current = '';
    }
    current += piece;
  }
  if (current) batches.push(current);

  const merged = { summary: '', stacks: new Set(), constructs: new Set(), resources: [] };
  const summaries = [];

  for (const batch of batches) {
    const result = await completeJSON({
      system: EXTRACT_SYSTEM,
      messages: [{ role: 'user', content: `Extract the Azure infrastructure inventory from these files:\n${batch}` }],
    });
    (result.stacks || []).forEach((s) => merged.stacks.add(s));
    (result.constructs || []).forEach((c) => merged.constructs.add(c));
    (result.resources || []).forEach((r) => merged.resources.push(r));
    if (result.summary) summaries.push(result.summary);
  }

  // If multiple batches produced multiple summaries, condense them into one.
  if (summaries.length === 1) {
    merged.summary = summaries[0];
  } else if (summaries.length > 1) {
    const condensed = await completeJSON({
      system: 'Condense these partial infrastructure summaries into one coherent paragraph. Return JSON: {"summary": "..."}',
      messages: [{ role: 'user', content: summaries.join('\n\n') }],
    });
    merged.summary = condensed.summary || summaries.join(' ');
  }

  return {
    summary: merged.summary,
    stacks: [...merged.stacks],
    constructs: [...merged.constructs],
    resources: merged.resources,
  };
}

/**
 * Full indexing pipeline:
 *  1. Fetch repo files from GitHub (pinned to a commit SHA)
 *  2. Extract structured resource inventory via Claude
 *  3. Chunk code + embed chunks via Voyage
 *  4. Persist repo, resources, and embedded chunks to Postgres/pgvector
 *
 * Re-indexing the same (url, branch, sub_path) replaces the prior index.
 */
export async function indexRepository({ url, branch = 'main', subPath = null, onProgress = () => {} }) {
  onProgress({ stage: 'fetch', message: 'Fetching repository from GitHub…' });
  const repo = await fetchRepo({ url, branch, subPath });
  onProgress({ stage: 'fetch', message: `Fetched ${repo.files.length} files at ${repo.commitSha.slice(0, 7)}` });

  onProgress({ stage: 'extract', message: 'Extracting infrastructure inventory with Claude…' });
  const inventory = await extractInventory(repo.files);
  onProgress({ stage: 'extract', message: `Found ${inventory.resources.length} resources, ${inventory.stacks.length} stacks` });

  onProgress({ stage: 'chunk', message: 'Chunking and embedding code…' });
  const chunks = chunkRepo(repo.files);
  // Also embed each resource as its own retrievable chunk and the summary.
  const resourceChunks = inventory.resources.map((r, i) => ({
    filePath: r.source_file || 'inventory',
    chunkIndex: 1000 + i,
    content: `Resource ${r.logicalName} of type ${r.resourceType} in ${r.region || 'unknown region'}, resource group ${r.resourceGroup || 'unknown'}. Properties: ${JSON.stringify(r.properties || {})}`,
    kind: 'resource',
  }));
  const summaryChunk = { filePath: 'summary', chunkIndex: 0, content: inventory.summary || '', kind: 'summary' };

  const allChunks = [summaryChunk, ...chunks, ...resourceChunks].filter((c) => c.content.trim());
  const vectors = await embed(allChunks.map((c) => c.content), 'document');
  onProgress({ stage: 'chunk', message: `Embedded ${allChunks.length} chunks` });

  onProgress({ stage: 'persist', message: 'Writing to vector store…' });
  const repoId = await withTransaction(async (client) => {
    // Replace any prior index for this repo/branch/path.
    await client.query(
      'DELETE FROM repositories WHERE url = $1 AND branch = $2 AND coalesce(sub_path, \'\') = coalesce($3, \'\')',
      [url, branch, subPath]
    );

    const repoRow = await client.query(
      `INSERT INTO repositories (url, owner, name, branch, sub_path, commit_sha, summary, stacks, constructs)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [url, repo.owner, repo.name, branch, subPath, repo.commitSha, inventory.summary,
       JSON.stringify(inventory.stacks), JSON.stringify(inventory.constructs)]
    );
    const id = repoRow.rows[0].id;

    for (let i = 0; i < allChunks.length; i++) {
      const c = allChunks[i];
      await client.query(
        `INSERT INTO chunks (repo_id, file_path, chunk_index, content, kind, embedding, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, c.filePath, c.chunkIndex, c.content, c.kind, pgvector.toSql(vectors[i]), JSON.stringify(c.metadata || {})]
      );
    }

    for (const r of inventory.resources) {
      await client.query(
        `INSERT INTO resources (repo_id, logical_name, resource_type, region, resource_group, properties, source_file)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, r.logicalName || r.name || 'unnamed', r.resourceType || r.type || 'unknown',
         r.region || null, r.resourceGroup || null, JSON.stringify(r.properties || {}), r.source_file || null]
      );
    }
    return id;
  });

  onProgress({ stage: 'done', message: 'Indexing complete.' });
  return {
    repoId,
    commitSha: repo.commitSha,
    fileCount: repo.files.length,
    chunkCount: allChunks.length,
    resourceCount: inventory.resources.length,
    stacks: inventory.stacks,
    constructs: inventory.constructs,
    summary: inventory.summary,
  };
}

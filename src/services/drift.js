import { query } from '../db/pool.js';
import { listDeployedResources } from './azure.js';
import { completeJSON } from './anthropic.js';

/**
 * Normalizes a name for fuzzy matching. CDKTF often appends hashes/suffixes
 * to deployed resource names, so we compare on a loose, lowercased basis.
 */
function normalize(name) {
  return (name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function looseMatch(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

/**
 * Compares the CDKTF-defined inventory for a repo against live Azure
 * resources and classifies each as:
 *   - deployed : defined in code AND present in Azure (same type)
 *   - pending  : defined in code, NOT found in Azure
 *   - drifted  : present in both but a config/property mismatch is detected
 *   - orphaned : present in Azure but NOT defined in code
 *
 * The deterministic matching does the heavy lifting; Claude is then used to
 * reason about config-level drift on the matched pairs (property differences
 * that a string comparison would miss).
 */
export async function detectDrift(repoId) {
  const codeRows = await query(
    'SELECT logical_name, resource_type, region, resource_group, properties FROM resources WHERE repo_id = $1',
    [repoId]
  );
  const codeResources = codeRows.rows;
  if (codeResources.length === 0) throw new Error('No resources indexed for this repo. Index it first.');

  const deployed = await listDeployedResources();

  const details = [];
  const matchedDeployed = new Set();

  for (const code of codeResources) {
    const match = deployed.find(
      (d, idx) =>
        !matchedDeployed.has(idx) &&
        d.type === code.resource_type &&
        looseMatch(d.name, code.logical_name)
    );

    if (!match) {
      details.push({
        name: code.logical_name,
        type: code.resource_type,
        region: code.region,
        resourceGroup: code.resource_group,
        codeState: 'Defined in code',
        azureState: 'Not found in Azure',
        driftStatus: 'pending',
      });
    } else {
      const idx = deployed.indexOf(match);
      matchedDeployed.add(idx);
      details.push({
        name: code.logical_name,
        type: code.resource_type,
        region: code.region,
        resourceGroup: code.resource_group,
        codeState: 'Defined in code',
        azureState: `Deployed in ${match.region}`,
        driftStatus: 'deployed', // may be upgraded to 'drifted' below
        _matchRaw: match.raw,
        _codeProps: code.properties,
      });
    }
  }

  // Anything deployed but never matched is orphaned (in cloud, not in code).
  deployed.forEach((d, idx) => {
    if (!matchedDeployed.has(idx)) {
      details.push({
        name: d.name,
        type: d.type,
        region: d.region,
        resourceGroup: d.resourceGroup,
        codeState: 'Not in code',
        azureState: `Deployed in ${d.region}`,
        driftStatus: 'orphaned',
      });
    }
  });

  // Config-level drift detection on matched pairs, via Claude.
  const matched = details.filter((d) => d.driftStatus === 'deployed' && d._matchRaw);
  if (matched.length > 0) {
    try {
      const driftAnalysis = await completeJSON({
        system: `You are an Azure config drift detector. For each resource pair (code-defined vs deployed), determine
if there is meaningful configuration drift (SKU, tier, region, tags, capacity, network config differing). Return JSON:
{"drifted": ["resourceName", ...]} listing only the names where deployed config differs from code intent.`,
        messages: [
          {
            role: 'user',
            content: JSON.stringify(
              matched.map((m) => ({
                name: m.name,
                type: m.type,
                codeProperties: m._codeProps,
                deployed: m._matchRaw,
              }))
            ),
          },
        ],
      });
      const driftedNames = new Set((driftAnalysis.drifted || []).map(normalize));
      for (const d of details) {
        if (d.driftStatus === 'deployed' && driftedNames.has(normalize(d.name))) {
          d.driftStatus = 'drifted';
          d.azureState = 'Deployed but config differs from code';
        }
      }
    } catch (err) {
      console.warn('[drift] Config drift analysis skipped:', err.message);
    }
  }

  // Strip internal fields before returning.
  details.forEach((d) => {
    delete d._matchRaw;
    delete d._codeProps;
  });

  const counts = { deployed: 0, pending: 0, drifted: 0, orphaned: 0 };
  details.forEach((d) => counts[d.driftStatus]++);

  // Persist the run.
  await query(
    `INSERT INTO drift_runs (repo_id, subscription, total, deployed, pending, drifted, orphaned, details)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [repoId, process.env.AZURE_SUBSCRIPTION_ID || null, details.length,
     counts.deployed, counts.pending, counts.drifted, counts.orphaned, JSON.stringify(details)]
  );

  return {
    total: details.length,
    ...counts,
    deployedPercent: details.length ? Math.round((counts.deployed / details.length) * 100) : 0,
    details,
  };
}

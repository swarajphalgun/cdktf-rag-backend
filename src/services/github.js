import { config } from '../config.js';

const RELEVANT_EXTENSIONS = ['.ts', '.js', '.py', '.json', '.hcl', '.tf', '.java', '.go', '.cs'];
const MAX_FILES = 200;
const MAX_FILE_BYTES = 200_000;

function parseRepoUrl(url) {
  const u = new URL(url);
  const [owner, rawName] = u.pathname.replace(/^\//, '').split('/');
  if (!owner || !rawName) throw new Error('Invalid GitHub URL: expected https://github.com/<owner>/<repo>');
  return { owner, name: rawName.replace(/\.git$/, '') };
}

function githubHeaders() {
  const headers = { Accept: 'application/vnd.github.v3+json', 'User-Agent': 'cdktf-rag' };
  if (config.github.token) headers.Authorization = `Bearer ${config.github.token}`;
  return headers;
}

function isRelevant(path, subPath) {
  if (subPath && !path.startsWith(subPath)) return false;
  if (/node_modules|\.terraform|cdktf\.out|dist\//.test(path)) return false;
  return RELEVANT_EXTENSIONS.some((ext) => path.endsWith(ext));
}

/**
 * Fetches the resolved commit SHA, the list of relevant file paths, and
 * the raw content of each. Returns { owner, name, branch, subPath, commitSha, files }.
 */
export async function fetchRepo({ url, branch = 'main', subPath = null }) {
  const { owner, name } = parseRepoUrl(url);
  const headers = githubHeaders();

  // Resolve branch -> commit SHA so we can pin the index to an exact commit.
  const refRes = await fetch(
    `https://api.github.com/repos/${owner}/${name}/commits/${branch}`,
    { headers }
  );
  if (!refRes.ok) {
    throw new Error(`GitHub commit lookup failed (${refRes.status}): ${await refRes.text()}`);
  }
  const commitSha = (await refRes.json()).sha;

  const treeRes = await fetch(
    `https://api.github.com/repos/${owner}/${name}/git/trees/${commitSha}?recursive=1`,
    { headers }
  );
  if (!treeRes.ok) {
    throw new Error(`GitHub tree fetch failed (${treeRes.status}): ${await treeRes.text()}`);
  }
  const tree = await treeRes.json();
  if (tree.truncated) {
    console.warn('[github] Tree response was truncated; some files may be missing for very large repos.');
  }

  const candidates = tree.tree
    .filter((node) => node.type === 'blob' && isRelevant(node.path, subPath) && node.size <= MAX_FILE_BYTES)
    .slice(0, MAX_FILES);

  const files = [];
  for (const node of candidates) {
    const rawUrl = `https://raw.githubusercontent.com/${owner}/${name}/${commitSha}/${node.path}`;
    const res = await fetch(rawUrl, { headers });
    if (!res.ok) continue;
    const content = await res.text();
    files.push({ path: node.path, content, size: content.length });
  }

  if (files.length === 0) {
    throw new Error('No relevant CDKTF/IaC files found in the repository (check sub-path and branch).');
  }

  return { owner, name, branch, subPath, commitSha, files };
}

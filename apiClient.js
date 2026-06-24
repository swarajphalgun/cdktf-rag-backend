/**
 * Drop-in client for the CDKTF Azure RAG backend.
 * Point BASE at your deployed API and call these from the UI you already have.
 *
 *   import { ragApi } from './apiClient.js';
 *   const repos = await ragApi.listRepos();
 */
const BASE = import.meta?.env?.VITE_API_URL || 'http://localhost:4000/api';

async function json(res) {
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  return res.json();
}

export const ragApi = {
  listRepos: () => fetch(`${BASE}/repos`).then(json),

  /**
   * Index a repo with live progress. `onProgress({type, stage, message})`
   * is called for each streamed event; resolves with the final result.
   */
  async index({ url, branch = 'main', subPath = null }, onProgress = () => {}) {
    const res = await fetch(`${BASE}/index`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, branch, subPath }),
    });
    if (!res.ok) throw new Error(`Index failed: HTTP ${res.status}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let result = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const evt = JSON.parse(line);
        if (evt.type === 'result') result = evt;
        else onProgress(evt);
      }
    }
    return result;
  },

  query: (repoId, question, history = []) =>
    fetch(`${BASE}/repos/${repoId}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, history }),
    }).then(json),

  runDrift: (repoId) =>
    fetch(`${BASE}/repos/${repoId}/drift`, { method: 'POST' }).then(json),

  getDrift: (repoId) => fetch(`${BASE}/repos/${repoId}/drift`).then(json),

  resources: (repoId) => fetch(`${BASE}/repos/${repoId}/resources`).then(json),

  report: (repoId, { focus, audience, context }) =>
    fetch(`${BASE}/repos/${repoId}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ focus, audience, context }),
    }).then(json),
};

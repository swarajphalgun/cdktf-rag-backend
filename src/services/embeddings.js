import { VoyageAIClient } from 'voyageai';
import { config } from '../config.js';

const client = new VoyageAIClient({ apiKey: config.embeddings.apiKey });

/**
 * Embeds an array of text chunks. `inputType` should be 'document' when
 * indexing and 'query' when retrieving — Voyage uses different prefixes
 * for each, which materially improves retrieval quality.
 *
 * Returns an array of number[] vectors aligned with the input order.
 */
export async function embed(texts, inputType = 'document') {
  if (!Array.isArray(texts)) texts = [texts];
  if (texts.length === 0) return [];

  // Voyage accepts up to 128 inputs per call; batch to be safe.
  const batches = [];
  for (let i = 0; i < texts.length; i += 96) batches.push(texts.slice(i, i + 96));

  const out = [];
  for (const batch of batches) {
    const res = await client.embed({
      model: config.embeddings.model,
      input: batch,
      inputType,
    });
    for (const item of res.data) out.push(item.embedding);
  }
  return out;
}

export async function embedQuery(text) {
  const [vec] = await embed([text], 'query');
  return vec;
}

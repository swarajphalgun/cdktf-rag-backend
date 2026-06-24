import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';

const client = new Anthropic({ apiKey: config.anthropic.apiKey });

/**
 * Thin wrapper around the Messages API. Returns the concatenated text of
 * all text blocks in the response.
 */
export async function complete({ system, messages, maxTokens = 2048, temperature = 0 }) {
  const res = await client.messages.create({
    model: config.anthropic.model,
    max_tokens: maxTokens,
    temperature,
    system,
    messages,
  });
  return res.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

/**
 * Calls the model and parses the response as JSON, stripping markdown
 * fences if the model wrapped its output. Throws if parsing fails.
 */
export async function completeJSON({ system, messages, maxTokens = 4096 }) {
  const text = await complete({
    system: `${system}\n\nRespond with valid JSON only. No markdown, no code fences, no commentary.`,
    messages,
    maxTokens,
  });
  const cleaned = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch (err) {
    throw new Error(`Model did not return valid JSON: ${err.message}\nRaw: ${cleaned.slice(0, 500)}`);
  }
}

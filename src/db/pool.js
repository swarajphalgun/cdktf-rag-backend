import pg from 'pg';
import pgvector from 'pgvector/pg';
import { config } from '../config.js';

const { Pool } = pg;

export const pool = new Pool({ connectionString: config.databaseUrl });

// Register the pgvector type on every new connection so we can pass
// JS arrays directly as `vector` parameters.
pool.on('connect', async (client) => {
  await pgvector.registerTypes(client);
});

export async function query(text, params) {
  const start = Date.now();
  const res = await pool.query(text, params);
  if (config.env === 'development') {
    console.log(`[db] ${text.split('\n')[0].slice(0, 60)}… (${Date.now() - start}ms, ${res.rowCount} rows)`);
  }
  return res;
}

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

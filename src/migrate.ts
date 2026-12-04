import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const sql = await readFile(new URL('../migrations/001_init.sql', import.meta.url), 'utf8');
  await pool.query(sql);
  console.log('Migration complete');
} finally { await pool.end(); }

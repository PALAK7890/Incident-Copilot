import type { PoolClient } from 'pg';

export class PgvectorUnavailable extends Error {
  constructor() {
    super('pgvector is required. Ask the database administrator to install and enable the vector extension in this database.');
  }
}

export async function requirePgvector(client: Pick<PoolClient, 'query'>) {
  try {
    await client.query('CREATE EXTENSION IF NOT EXISTS vector');
  } catch (error) {
    // PostgreSQL can include connection-specific details in driver errors.
    const code = (error as { code?: string } | null)?.code;
    if (code === '42501' || code === '0A000' || code === '58P01')
      throw new PgvectorUnavailable();
    throw error;
  }
}

import pg from "pg";

// TODO: tune pool size once we know concurrent-call load (see metrics/capacity in build plan).
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
});

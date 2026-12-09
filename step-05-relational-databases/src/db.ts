import pg from "pg";

export async function withNeonClient<T>(
  connectionString: string,
  fn: (client: pg.Client) => Promise<T>
): Promise<T> {
  const client = new pg.Client({ connectionString });
  client.on("error", (err) => {
    console.error("Neon pg.Client error:", err.message);
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

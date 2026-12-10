import { defineConfig } from 'drizzle-kit';

// Migrations are generated with `bun run db:generate` and stored next to this file.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_PATH ?? './data/app.sqlite',
  },
});

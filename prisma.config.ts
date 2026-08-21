import 'dotenv/config'
import { defineConfig } from 'prisma/config'

// Заглушка нужна, чтобы `prisma generate` работал без подключения к базе
// (например, на этапе сборки, когда DATABASE_URL ещё не задан).
const PLACEHOLDER_URL = 'postgresql://user:password@localhost:5432/postgres'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL || PLACEHOLDER_URL,
  },
})

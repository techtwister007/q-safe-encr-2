import { defineConfig } from 'vitest/config';
import path from 'node:path';
export default defineConfig({
  resolve: { alias: { '@vs/core': path.resolve(__dirname, 'packages/core/src/index.ts') } },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://vs_owner:vs@localhost:5432/vectorscale_test', APP_DATABASE_URL: process.env.TEST_APP_DATABASE_URL ?? 'postgres://vs_app:vs_app@localhost:5432/vectorscale_test', VS_SECRET: 'test-secret' },
  },
});

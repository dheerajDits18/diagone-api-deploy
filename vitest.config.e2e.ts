import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.e2e-spec.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      RUN_SCHEDULER: 'false',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://diagone:diagone@localhost:5432/diagone_test',
      STORAGE_DIR: './storage-test',
      // Local test database only; seed refuses SEED_PASSWORD for any other database.
      SEED_PASSWORD: 'e2e-Local-Only-Password-1',
    },
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});

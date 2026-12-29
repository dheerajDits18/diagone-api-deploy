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
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ??
        'postgres://diagone:diagone@localhost:5432/diagone_test',
      // Tests keep files in the test database, never in a real bucket from a developer's .env.
      S3_ENDPOINT: '',
      S3_REGION: '',
      S3_BUCKET: '',
      S3_ACCESS_KEY_ID: '',
      S3_SECRET_ACCESS_KEY: '',
      // Tests never make a paid call: a key in a developer's .env is not used.
      ANTHROPIC_API_KEY: '',
      // Local test database only; seed refuses SEED_PASSWORD for any other database.
      SEED_PASSWORD: 'e2e-Local-Only-Password-1',
      // Test-only value: the e2e tests act as the frontend server with it.
      PROXY_SHARED_SECRET: 'e2e-only-proxy-secret-0123456789abcdef',
    },
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});

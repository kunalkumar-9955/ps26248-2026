import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Ensure the in-memory DB path is set before any module is imported
    env: {
      DATABASE_PATH: ':memory:',
    },
  },
});

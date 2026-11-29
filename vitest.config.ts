import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Pure simulation-mechanics tests run in a plain Node environment; no
    // browser is needed (three.js math objects work without a renderer).
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
  },
});

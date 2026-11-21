import type { Config } from 'jest';

const config: Config = {
  rootDir: '.',
  testEnvironment: 'node',
  moduleFileExtensions: ['js', 'json', 'ts'],
  testMatch: ['<rootDir>/src/**/*.spec.ts', '<rootDir>/test/lint.spec.ts'],
  transform: { '^.+[.]ts$': 'ts-jest' },
  passWithNoTests: true,
  // Only enforced when jest runs with --coverage (the fee rules must keep 100% branch coverage).
  coverageThreshold: { global: {}, './src/fees/fee-rules.ts': { branches: 100 } },
};

export default config;

import { defineConfig, mergeConfig } from 'vitest/config';
import baseConfig from './vitest.config.js';

// The base config plus the clock-skew setup file, used only by the
// `clock-skew` CI job (deferred #24). See scripts/clock-skew-setup.mjs.
//
// Composed from the base config rather than copied from it. The copy had
// drifted once already: it lost the `data/**` exclude, so on a machine with
// leftover task worktrees under data/workspaces the gate swept the checked-out
// projects' own test files and reported ~180 failures that belonged to neither
// this repo nor the skewed clock. CI never saw it because that directory is
// empty on a runner.
export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      setupFiles: ['scripts/clock-skew-setup.mjs'],
    },
  }),
);

// ESLint 9 flat config. Baseline policy (deferred #38): error-level rules only,
// so a clean run fails the CI gate without dragging every historical style
// wart in as a warning. Rules that TypeScript already owns via tsconfig
// (strict / noUnusedLocals / noUnusedParameters / exactOptionalPropertyTypes)
// are turned off here: duplicate enforcement adds noise, not signal.
//
// no-explicit-any is off in the baseline: the 24 remaining sites are protocol
// payloads without a static schema (JSON-RPC envelopes, foreign peer cards),
// where `any` is the documented honest annotation (deferred #37 closed on the
// same policy). Re-enable it as its own migration when those shapes get types.
//
// P3-4 (review 2026-11-05) — stage 1 is now enabled: `no-floating-promises` and
// `no-misused-promises` run on `src/**` and `tests/**` through the project service (tsconfig.json
// covers both). The remaining type-checked families still stay off: the original trial reported
// 2,534 findings (2,518 in TS files; the other 16 are `.mjs`/config files the project service does
// not cover) and unsafe-* / require-await are far above the 50-finding budget for a clean gate.
// Staged plan: (2) adopt `recommendedTypeChecked` per directory (core/ first) so each step is
// reviewable; (3) only after the unsafe-* families are typed down to zero does the whole config
// switch. Until then tsc strict remains the type-level gate.
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // `data/` holds runtime state and per-task isolated worktrees, not source.
  { ignores: ['dist/', 'packages/zeus-client/dist/', 'node_modules/', 'data/'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    files: ['src/**/*.ts', 'tests/**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },
  {
    // Test doubles and fixtures are intentionally loosely typed: fake fetch implementations, partial
    // ports and casted literals would otherwise flood the gate with unsafe-* findings. Keep them
    // visible as warnings instead of switching the rules off, so new noise is still reviewable.
    files: ['tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'warn',
      '@typescript-eslint/no-unsafe-member-access': 'warn',
      '@typescript-eslint/no-unsafe-call': 'warn',
      '@typescript-eslint/no-unsafe-argument': 'warn',
      '@typescript-eslint/no-unsafe-return': 'warn',
      '@typescript-eslint/require-await': 'warn',
    },
  },
  {
    // Outbound guard fence at the AST level (design constraint 5 in AGENTS.md).
    // tests/outbound-guard-drift.test.ts matches three text spellings; text
    // cannot see `cond ? fetch : x`, `fetch.bind(...)`, a bare reference handed
    // to a helper, or an import of undici's own request APIs, and it walks
    // src/**/*.ts only. These rules judge references instead:
    // no-restricted-globals flags every read of the global `fetch` that is not
    // shadowed, and says nothing about type positions (`typeof fetch`), property
    // names (`opts.fetch`) or object keys. Scope is src/ on purpose:
    // scripts/*.mjs are operator-run clients calling a loopback Zeus, and
    // packages/zeus-client is an API client, not a server resolving URLs it was
    // handed.
    files: ['src/**/*.ts', 'src/**/*.js'],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'fetch',
          message: 'Use guardedFetch from util/outbound-dns.js: the bare global fetch bypasses the outbound guard (AGENTS.md constraint 5).',
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'MemberExpression[object.name="globalThis"][property.name="fetch"][computed=false]',
          message: 'Use guardedFetch from util/outbound-dns.js: the bare global fetch bypasses the outbound guard (AGENTS.md constraint 5).',
        },
        {
          selector: 'MemberExpression[object.name="globalThis"][property.type="Literal"][property.value="fetch"][computed=true]',
          message: 'Use guardedFetch from util/outbound-dns.js: the bare global fetch bypasses the outbound guard (AGENTS.md constraint 5).',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'undici',
              importNames: ['fetch', 'request', 'stream', 'pipeline'],
              allowTypeImports: true,
              message: 'Send through guardedFetch: undici request APIs bypass the outbound guard (AGENTS.md constraint 5).',
            },
          ],
        },
      ],
    },
  },
  {
    // guardedFetch's definition is the one module that wraps the runtime fetch
    // and builds the guarded dispatcher.
    files: ['src/util/outbound-dns.ts'],
    rules: {
      'no-restricted-globals': 'off',
      'no-restricted-syntax': 'off',
    },
  },
  {
    // Pure browser-side console scripts are embedded inline by the server and
    // call same-origin HTTP from the operator's browser. Only the exact browser
    // module is exempt from bare-fetch; globalThis.fetch stays fenced, and the
    // server .ts shells are no longer exempt anywhere.
    files: ['src/http/client/scheduled.js', 'src/http/client/board.js', 'src/http/client/supervisor.js'],
    rules: {
      'no-restricted-globals': 'off',
    },
  },
  {
    // Shipped scripts are plain .mjs without type information, so the type-aware unsafe-* rules
    // cannot run there. Only the core require-await rule is downgraded to a warning.
    files: ['scripts/**/*.mjs'],
    rules: {
      'require-await': 'warn',
    },
  },
  {
    // Files that no tsconfig covers must never reach the project service. An explicit
    // non-type-aware block keeps them parsed as plain JavaScript (no ignore needed) and removes the
    // parse-error bucket that a global projectService would produce.
    files: ['**/*.mjs'],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: false,
      },
    },
  },
);

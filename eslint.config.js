import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default defineConfig([
  globalIgnores(['dist', 'Microsoft', 'supabase/functions']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [js.configs.recommended],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    // `import React` is a convention of this project, not needed by the compiler.
    rules: { 'no-unused-vars': ['error', { varsIgnorePattern: '^React$', argsIgnorePattern: '^_', ignoreRestSiblings: true }] }
  },
  {
    files: ['src/**/*.{js,jsx}'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: globals.browser },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error' }
  },
  { files: ['public/start.js', 'artifacts/**/*.js'], languageOptions: { globals: globals.browser } },
  { files: ['public/sw.js'], languageOptions: { globals: globals.serviceworker } },
  { files: ['api/**', 'server/**', 'tests/**', 'scripts/**', 'build/**', '*.js'], languageOptions: { globals: globals.node } }
]);

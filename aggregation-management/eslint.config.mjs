// @ts-check
import eslint from '@eslint/js';
import angular from 'angular-eslint';
import tseslint from 'typescript-eslint';

/**
 * SailPoint API paths and versions live only in src/app/api (api-versions.ts and
 * endpoints.ts). These selectors catch hand-built paths such as `/sources/v1/...`,
 * `/v2026/sources` or `/beta/...` anywhere else.
 */
const API_PATH = String.raw`/^\/(?:v\d+|beta|v20\d\d)\/|^\/[a-z][a-z-]*\/v\d+(?:\/|$)/`;
const HAND_BUILT_PATH_MESSAGE = 'Do not build SailPoint API paths here. Add the endpoint to src/app/api/endpoints.ts and call it by key.';

export default tseslint.config(
  { ignores: ['dist/**', '.angular/**', 'node_modules/**', 'src/app/core/spds-prime-theme.ts'] },
  {
    files: ['**/*.ts'],
    extends: [eslint.configs.recommended, ...tseslint.configs.recommended, ...tseslint.configs.stylistic, ...angular.configs.tsRecommended],
    processor: angular.processInlineTemplates,
    rules: {
      '@angular-eslint/directive-selector': ['error', { type: 'attribute', prefix: 'app', style: 'camelCase' }],
      '@angular-eslint/component-selector': ['error', { type: 'element', prefix: 'app', style: 'kebab-case' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/app/api/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: `Literal[value=${API_PATH}]`, message: HAND_BUILT_PATH_MESSAGE },
        { selector: `TemplateElement[value.raw=${API_PATH}]`, message: HAND_BUILT_PATH_MESSAGE },
        {
          selector: "MemberExpression[property.name='api'][object.property.name='sdk']",
          message: 'Call SailPoint APIs through IscApiService, not sdk.api.',
        },
      ],
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Call SailPoint APIs through IscApiService.' }],
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/app/app.config.ts', 'src/**/*.spec.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: '@angular/common/http', message: 'Call SailPoint APIs through IscApiService, not HttpClient.' }],
          patterns: [
            {
              group: ['@sailpoint/angular-sdk/*'],
              message: 'The typed SDK services bypass the endpoint registry. Call SailPoint APIs through IscApiService.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/app/core/sailpoint-plugin.service.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    files: ['src/**/*.spec.ts', 'src/test-setup.ts', 'src/**/*.testing.ts'],
    rules: { '@typescript-eslint/no-empty-function': 'off' },
  },
  {
    files: ['**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
    rules: {},
  },
);

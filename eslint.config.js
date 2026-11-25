'use strict';

const { defineConfig, globalIgnores } = require( 'eslint/config' );
const globals = require( 'globals' );
const chaiFriendly = require( 'eslint-plugin-chai-friendly' );
const cypress = require( 'eslint-plugin-cypress/flat' );
const wikimedia = require( 'eslint-config-wikimedia/flat' );

module.exports = defineConfig( [
	globalIgnores( [
		// Build
		'coverage/',
		'vendor/',

		// Cypress binary cache
		'cypress/.cache/',

		// Language files written automatically by TranslateWiki
		'**/i18n/**/*.json',
		'!**/i18n/**/en.json',
		'!**/i18n/**/qqq.json',
	] ),

	{
		extends: [ wikimedia( 'mediawiki' ) ],
		rules: {
			'no-implicit-globals': 'off',
		},
	},

	// Code which runs in MediaWiki
	{
		files: [ 'resources/**/*.vue' ],
		extends: [ wikimedia( 'client/common', 'vue3/es2019' ) ],
		rules: {
			'max-len': 'off',
			'template-curly-spacing': 'off',
			'vue/component-name-in-template-casing': [
				'error',
				'kebab-case',
			],
			'vue/max-len': [
				'error',
				{
					code: 120,
					template: 120,
					comments: 120,
				},
			],
		},
	},
	{
		files: [ 'resources/**/*.js' ],
		ignores: [ '**/*.test.js' ],
		extends: [ wikimedia( 'client' ) ],
		languageOptions: {
			sourceType: 'commonjs',
		},
		rules: {
			'template-curly-spacing': 'off',
		},
	},

	// Vitest tests
	{
		files: [ '**/*.test.js' ],
		extends: [ wikimedia( 'server' ) ],
		languageOptions: {
			ecmaVersion: 2022,
			sourceType: 'module',
			globals: {
				// From `env: { browser: true }`
				...globals.browser,
				afterAll: 'readonly',
				afterEach: 'readonly',
				beforeAll: 'readonly',
				beforeEach: 'readonly',
				describe: 'readonly',
				expect: 'readonly',
				it: 'readonly',
				test: 'readonly',
				vi: 'readonly',
			},
		},
		rules: {
			'template-curly-spacing': 'off',
			'es-x/no-dynamic-import': 'off',
		},
	},
	{
		files: [
			'vitest.config.mjs',
			'vitest.setup.js',
		],
		languageOptions: {
			ecmaVersion: 2022,
			sourceType: 'module',
			globals: {
				...globals.es2021,
				...globals.node,
				vi: 'readonly',
			},
		},
	},
	{
		files: [ 'vitest.config.mjs' ],
		rules: {
			'compat/compat': 'off',
			'es-x/no-import-meta': 'off',
			'es-x/no-string-prototype-matchall': 'off',
			'n/no-unsupported-features/node-builtins': 'off',
		},
	},

	{
		files: [
			'**/*.js',
			'**/*.vue',
		],
		rules: {
			'comma-dangle': [
				'error',
				'always-multiline',
			],
		},
	},

	// Cypress tests
	{
		files: [ 'cypress/**' ],
		extends: [
			wikimedia( 'server' ),
			cypress.configs.recommended,
			chaiFriendly.configs.recommendedFlat,
		],
		languageOptions: {
			// Cypress sets 2019, but eslintrc used the server config's 2022
			ecmaVersion: 2022,
			sourceType: 'module',
		},
	},
] );

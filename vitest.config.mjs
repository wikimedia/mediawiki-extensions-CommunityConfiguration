import { resolve } from 'node:path';

import MagicString from 'magic-string';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

// The plugins below edit through MagicString and return its source map, so that coverage and
// stack traces point at the original source lines instead of the transformed ones.

// MagicString counterpart of `code.replace( pattern, replacer )`. Matches run against the
// original code, so they don't see earlier edits. Returning `undefined` leaves the match as is.
function replaceAll( s, code, pattern, replacer ) {
	for ( const match of code.matchAll( pattern ) ) {
		const replacement = replacer( ...match );
		if ( replacement === undefined ) {
			continue;
		}
		const end = match.index + match[ 0 ].length;
		if ( replacement ) {
			s.overwrite( match.index, end, replacement );
		} else {
			s.remove( match.index, end );
		}
	}
}

function toResult( s, id ) {
	return { code: s.toString(), map: s.generateMap( { hires: true, source: id } ) };
}

function resolveModulePath( path ) {
	if ( path === 'ext.communityConfiguration.Editor.common' ) {
		return resolve(
			import.meta.dirname,
			'resources/ext.communityConfiguration.Editor.common/index.js'
		).replace( /\\/g, '/' );
	}
	if ( path === 'ext.communityConfiguration.Editor.controls' ) {
		return resolve(
			import.meta.dirname,
			'resources/ext.communityConfiguration.Editor/lib/json-form/index.js'
		).replace( /\\/g, '/' );
	}
	return path.replace( /\\/g, '/' );
}

// Redirects `require('ext.communityConfiguration.<name>')` to the actual index.js path.
function redirectResourceLoader( s, code ) {
	replaceAll(
		s, code,
		/require\s*\(\s*['"](ext\.communityConfiguration\.[^'"]+)['"]\s*\)/g,
		( _match, path ) => `require( '${ resolveModulePath( path ) }' )`
	);
}

// Absolute JSON paths cannot be resolved by Vite's import analysis, so those requires are left
// alone. Relative JSON paths are fine: they go through `resolve.alias` like any other specifier,
// which is what allows a test to intercept them with `vi.doMock()`.
function skipHoist( path ) {
	return path.endsWith( '.json' ) && path.startsWith( '/' );
}

// Converts `const X = require(...)` and `const { A, B } = require(...)` to hoisted ESM imports.
// Removes the require statements from `s` and returns the collected imports separately so the
// caller can insert them at the correct position.
function hoistRequires( s, code ) {
	const imports = [];
	// Destructured: const { A, B } = require('path') → import { A, B } from 'path'.
	replaceAll(
		s, code,
		/const\s+\{\s*([^}]+?)\s*\}\s*=\s*require\s*\(\s*['"]([^'"]+)['"]\s*\)\s*;?/g,
		( _match, names, path ) => {
			if ( skipHoist( path ) ) {
				return;
			}
			const cleanNames = names.split( ',' ).map( ( n ) => n.trim() ).join( ', ' );
			imports.push( `import { ${ cleanNames } } from '${ resolveModulePath( path ) }';` );
			return '';
		}
	);
	// Default: const X = require('path') → import X from 'path'.
	replaceAll(
		s, code,
		/const\s+(\w+)\s*=\s*require\s*\(\s*['"]([^'"]+)['"]\s*\)\s*;?/g,
		( _match, varName, path ) => {
			if ( skipHoist( path ) ) {
				return;
			}
			imports.push( `import ${ varName } from '${ resolveModulePath( path ) }';` );
			return '';
		}
	);
	return imports;
}

// Transform plain JS resource files that contain ResourceLoader module names or require .vue
const fixJsRequires = {
	name: 'fix-js-requires',
	enforce: 'pre',
	transform( code, id ) {
		if ( !id.includes( '/resources/' ) || !id.endsWith( '.js' ) ) {
			return;
		}
		const s = new MagicString( code );

		// Step 1: Redirect ResourceLoader module names to actual file paths.
		redirectResourceLoader( s, code );

		const hasVueRequire = /require\s*\(\s*['"][^'"]+\.vue['"]/.test( code );
		const hasRequire = /\bconst\s+[\w{}\s,]+=\s*require\s*\(/.test( code );
		if ( !s.hasChanged() && !hasVueRequire && !hasRequire ) {
			return;
		}

		// Step 2: Convert `module.exports = { A, B }` to named exports plus a default export.
		replaceAll(
			s, code,
			/module\.exports\s*=\s*(?:exports\s*=\s*)?\{\s*([\w,\s]+?)\s*\}\s*;?/g,
			( _match, exportsList ) => {
				const names = exportsList.split( ',' ).map( ( n ) => n.trim() ).filter( Boolean ).join( ', ' );
				return `const moduleExports = { ${ names } };\n` +
					`export default moduleExports;\nexport { ${ names } };`;
			}
		);
		replaceAll( s, code, /(?<![.\w])exports\.(?=\w)/g, () => 'moduleExports.' );

		// Step 3: Convert all `const X = require(...)` to hoisted ESM imports.
		const imports = hoistRequires( s, code );
		if ( imports.length ) {
			s.prepend( imports.join( '\n' ) + '\n' );
		}
		return toResult( s, id );
	}
};

// Pre-process Vue SFCs before @vitejs/plugin-vue
const fixVueSfc = {
	name: 'fix-vue-sfc',
	enforce: 'pre',
	transform( code, id ) {
		if ( !id.endsWith( '.vue' ) ) {
			return;
		}
		const s = new MagicString( code );
		// 1. Strip style blocks.
		replaceAll( s, code, /<style[\s\S]*?<\/style>/g, () => '' );
		// 2. Convert CJS component export to ESM.
		replaceAll( s, code, /module\.exports\s*=\s*(?:exports\s*=)?/g, () => 'export default ' );
		// 3. Redirect ResourceLoader module names to actual index.js paths.
		redirectResourceLoader( s, code );
		// 4. Hoist all `const X = require(...)` to ESM imports
		const imports = hoistRequires( s, code );
		const scriptTag = /<script[^>]*>/.exec( code );
		if ( imports.length && scriptTag ) {
			s.appendLeft( scriptTag.index + scriptTag[ 0 ].length, `\n${ imports.join( '\n' ) }` );
		}
		return toResult( s, id );
	}
};

export default defineConfig( {
	plugins: [ fixJsRequires, fixVueSfc, vue() ],

	resolve: {
		alias: [
			{
				find: /^ext\.communityConfiguration\.Editor\.common$/,
				replacement: resolve(
					import.meta.dirname,
					'resources/ext.communityConfiguration.Editor.common/index.js'
				),
			},
			{
				find: /^ext\.communityConfiguration\.Editor\.controls$/,
				replacement: resolve(
					import.meta.dirname,
					'resources/ext.communityConfiguration.Editor/lib/json-form/index.js'
				),
			},
			{
				find: /^(.*\/)?codex\.js$/,
				replacement: '@wikimedia/codex',
			},
			{
				find: /^(.*\/)?icons\.json$/,
				replacement: '@wikimedia/codex-icons',
			},
		],
	},

	test: {
		environment: 'jsdom',
		globals: true,
		clearMocks: true,
		include: [
			'resources/**/*.test.js',
		],
		setupFiles: [
			'./vitest.setup.js',
		],
		coverage: {
			enabled: true,
			provider: 'istanbul',
			reportsDirectory: 'coverage',
			reporter: [ 'clover', 'json', 'lcov', 'text' ],
			include: [
				'resources/ext.communityConfiguration.Editor/**/*.(js|vue)',
			],
			thresholds: {
				branches: 5,
				functions: 12,
				lines: 42,
			},
		},
	},
} );

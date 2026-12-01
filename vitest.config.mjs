import { resolve } from 'node:path';

import MagicString from 'magic-string';
import { normalizePath, parseAst } from 'vite';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

// The code in resources/ is CommonJS for ResourceLoader. Vitest loads a require() call through
// Node.js, so resolve.alias, the Vue plugin, vi.mock() and coverage do not apply to it. The
// plugin below changes each file in resources/ to an ES module before the other plugins see it.
//
// The plugin keeps the behaviour of CommonJS: each module has one export, and a require() gives
// that export. Thus the code and the tests need no changes.
//
// The plugin edits through MagicString and returns its source map, so that coverage and stack
// traces point at the original source lines instead of the transformed ones.

// Only the files of this repository. Vite gives the paths with forward slashes on all platforms.
const RESOURCES = normalizePath( resolve( import.meta.dirname, 'resources' ) ) + '/';

// Gives the value that require() gives in CommonJS. A module of this repository, and a JSON
// file, has a default export. A package such as vue or @wikimedia/codex has named exports only,
// so the value is the namespace.
const CJS_INTEROP = 'const cjsInterop = ( ns ) => ( \'default\' in ns ? ns.default : ns );';

// Calls `visit` for each node of the syntax tree from parseAst(), also the nodes inside
// functions. A require() can be anywhere, so a scan of the top-level statements is not
// sufficient.
function walk( node, visit, parent = null ) {
	if ( !node || typeof node.type !== 'string' ) {
		return;
	}
	visit( node, parent );
	for ( const value of Object.values( node ) ) {
		if ( Array.isArray( value ) ) {
			value.forEach( ( child ) => walk( child, visit, node ) );
		} else if ( value && typeof value === 'object' ) {
			walk( value, visit, node );
		}
	}
}

function isIdentifier( node, name ) {
	return node && node.type === 'Identifier' && node.name === name;
}

// `module.exports`
function isModuleExports( node ) {
	return node && node.type === 'MemberExpression' && !node.computed &&
		isIdentifier( node.object, 'module' ) && isIdentifier( node.property, 'exports' );
}

// The variable `exports`, not a property name such as `x.exports` or `{ exports: 1 }`.
function isExportsVariable( node, parent ) {
	if ( !isIdentifier( node, 'exports' ) ) {
		return false;
	}
	const isPropertyName = parent && !parent.computed && (
		( parent.type === 'MemberExpression' && parent.property === node ) ||
		( [ 'Property', 'MethodDefinition', 'PropertyDefinition' ].includes( parent.type ) &&
			parent.key === node )
	);
	return !isPropertyName;
}

// `module.exports` or a use of the variable `exports`, the forms that rewriteExports() can
// handle or reject.
function isExportsAccess( node, parent ) {
	return isModuleExports( node ) || isExportsVariable( node, parent );
}

// Changes `module.exports = exports = value;` (or `module.exports = value;`) in the top-level
// statements to `export default value;`. Returns the nodes that it changed, so that
// rewriteRequires() does not reject them.
function rewriteExports( s, ast, offset ) {
	const handled = new Set();
	for ( const statement of ast.body ) {
		const expr = statement.type === 'ExpressionStatement' && statement.expression;
		if ( !expr || expr.type !== 'AssignmentExpression' || !isModuleExports( expr.left ) ) {
			continue;
		}
		handled.add( expr.left );
		// Skip the `exports =` part of `module.exports = exports = value`.
		let value = expr.right;
		if ( value.type === 'AssignmentExpression' && isIdentifier( value.left, 'exports' ) ) {
			handled.add( value.left );
			value = value.right;
		}
		s.overwrite( offset + expr.start, offset + value.start, 'export default ' );
	}
	return handled;
}

// Changes each `require( 'name' )` to `cjsInterop( cjsImportN )`, and returns the imports
// `import * as cjsImportN from 'name';` to add at the top. The require() call stays where it
// was, so destructuring and other expressions around it work as before:
//
//   const { a } = require( './x.js' );  →  const { a } = cjsInterop( cjsImport0 );
//
// The imports run before the module code, also for a require() inside a function.
// ResourceLoader does not allow circular requires, so this order does not cause a problem.
//
// Other code that this function cannot change stops the transform with an error. Without the
// error, the code would silently load a second copy of the module, which the aliases, mocks and
// coverage do not see.
function rewriteRequires( s, ast, offset, handled, fail ) {
	const imports = [];
	walk( ast, ( node, parent ) => {
		if ( node.type === 'CallExpression' && isIdentifier( node.callee, 'require' ) ) {
			// Vite must know the name of the module, so the name must be a string literal.
			const arg = node.arguments[ 0 ];
			if ( node.arguments.length !== 1 || arg.type !== 'Literal' || typeof arg.value !== 'string' ) {
				fail( node, 'require() needs exactly one string literal' );
			}
			const name = `cjsImport${ imports.length }`;
			imports.push( `import * as ${ name } from ${ JSON.stringify( arg.value ) };` );
			s.overwrite( offset + node.start, offset + node.end, `cjsInterop( ${ name } )` );
		} else if ( isExportsAccess( node, parent ) && !handled.has( node ) ) {
			fail( node, 'module.exports or exports is only supported in `module.exports = exports = value;`' );
		}
	} );
	return imports;
}

// Changes the CommonJS in `code` to an ES module. `code` starts at `offset` in the string of
// `s`: 0 for a .js file, the start of the script block for a .vue file. Returns the code to add
// at the top of `code`.
function rewriteCommonJs( s, code, offset, id ) {
	const fail = ( node, message ) => {
		throw new Error( `${ id }: ${ message } (offset ${ node.start }). ` +
			'Change the code or extend the transform in vitest.config.mjs.' );
	};
	const ast = parseAst( code );

	// Step 1: Change the export of the module to a default export.
	const handled = rewriteExports( s, ast, offset );

	// Step 2: Change each require() to an import. This step also rejects other uses of
	// module.exports and exports, so it must come after step 1.
	const imports = rewriteRequires( s, ast, offset, handled, fail );

	return imports.length ? `${ imports.join( '\n' ) }\n${ CJS_INTEROP }\n` : '';
}

function toResult( s, id ) {
	return { code: s.toString(), map: s.generateMap( { hires: true, source: id } ) };
}

const commonJsToEsm = {
	name: 'commonjs-to-esm',
	// Run before @vitejs/plugin-vue, which needs `export default` to find the component.
	enforce: 'pre',
	transform( code, id ) {
		if ( !id.startsWith( RESOURCES ) ) {
			return;
		}

		// A .js file: rewrite the full file.
		if ( id.endsWith( '.js' ) ) {
			const s = new MagicString( code );
			s.prepend( rewriteCommonJs( s, code, 0, id ) );
			return toResult( s, id );
		}

		// A .vue file: rewrite the script block only.
		if ( id.endsWith( '.vue' ) ) {
			const s = new MagicString( code );

			// Step 1: Remove the style blocks. They import Less files of MediaWiki core, which
			// the tests cannot resolve, and the tests do not need styles. The lookahead keeps
			// tags such as <style-guide> in the template.
			for ( const match of code.matchAll( /<style(?=[\s>])[\s\S]*?<\/style>/g ) ) {
				s.remove( match.index, match.index + match[ 0 ].length );
			}

			// Step 2: Find the script block. A second block, such as <script setup>, needs
			// changes to the transform, so stop with an error.
			const scripts = [ ...code.matchAll( /(<script(?=[\s>])[^>]*>)([\s\S]*?)<\/script>/g ) ];
			if ( scripts.length > 1 ) {
				throw new Error( `${ id }: the transform in vitest.config.mjs supports one <script> block only.` );
			}

			// Step 3: Rewrite the CommonJS in the script block, and add the imports at the start
			// of the block.
			if ( scripts.length ) {
				const [ , openTag, script ] = scripts[ 0 ];
				const start = scripts[ 0 ].index + openTag.length;
				s.appendLeft( start, `\n${ rewriteCommonJs( s, script, start, id ) }` );
			}
			return toResult( s, id );
		}
	},
};

export default defineConfig( {
	plugins: [ commonJsToEsm, vue() ],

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
		// Run each test file in a VM context. Each file keeps its own globals and modules, but
		// the worker creates the jsdom environment only one time.
		pool: 'vmThreads',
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

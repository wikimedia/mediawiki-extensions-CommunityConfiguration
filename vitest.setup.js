/* global vi:false */
'use strict';

import failOnConsole from 'vitest-fail-on-console';

failOnConsole();

const Module = require( 'module' );
const originalRequire = Module.prototype.require;
const virtualModules = new Map();

const originalDoMock = vi.doMock;
vi.doMock = function ( id, factory, options ) {
	if ( typeof factory === 'function' ) {
		virtualModules.set( id, factory() );
	}
	return originalDoMock.call( vi, id, factory, options );
};

Module.prototype.require = function ( id ) {
	if ( virtualModules.has( id ) ) {
		return virtualModules.get( id );
	}
	return originalRequire.apply( this, arguments );
};

function MWMessageMock() {}
MWMessageMock.prototype.exists = vi.fn();

// Mock MW object
const mw = {
	log: {
		error: vi.fn(),
		warn: vi.fn(),
	},
	config: {
		get: vi.fn(),
	},
	loader: {
		using: vi.fn().mockResolvedValue( undefined ),
	},
	Message: MWMessageMock,
	user: {
		getId: vi.fn(),
		getName: vi.fn(),
		isAnon: vi.fn().mockReturnValue( true ),
		options: {
			get: vi.fn(),
		},
	},
};

global.mw = mw;

function fakeMessageRendering( key, ...params ) {
	if ( params.length === 0 ) {
		return key;
	}
	return key + ': ' + params.join( ', ' );
}

// eslint-disable-next-line jsdoc/require-param
/**
 * simplified version of core's i18n-html directive
 */
function fakeRenderI18nHtml( el, binding ) {
	let message;

	if ( Array.isArray( binding.value ) ) {
		if ( binding.arg === undefined ) {
			// v-i18n-html="[ ...params ]" (error)
			throw new Error( 'v-i18n-html used with parameter array but without message key' );
		}
		// v-i18n-html:messageKey="[ ...params ]"
		message = fakeMessageRendering( binding.arg, ...binding.value );
	} else if ( binding.value instanceof mw.Message ) {
		// v-i18n-html="mw.message( '...' ).params( [ ... ] )"
		message = binding.value;
	} else {
		// v-i18n-html:foo or v-i18n-html="'foo'"
		message = binding.arg || binding.value;
	}

	el.innerHTML = message;
}

// eslint-disable-next-line jsdoc/require-returns,jsdoc/require-param
/**
 * this provides defaults only for the functionality by mediawiki
 */
global.getGlobalMediaWikiMountingOptions = function ( provide = {}, directives = {}, mocks = {} ) {
	return {
		directives: {
			'i18n-html': {
				mounted: fakeRenderI18nHtml,
				updated: fakeRenderI18nHtml,
			},
			...directives,
		},
		mocks: {
			$i18n: vi.fn( ( key, ...params ) => ( {
				text: () => fakeMessageRendering( key, ...params ),
				toString: () => fakeMessageRendering( key, ...params ),
			} ) ),
			...mocks,
		},
		provide: {
			i18n: vi.fn( ( key, ...params ) => ( {
				text: () => fakeMessageRendering( key, ...params ),
				toString: () => fakeMessageRendering( key, ...params ),
				exists: vi.fn( () => true ),
			} ) ),
			...provide,
		},
	};
};

// eslint-disable-next-line jsdoc/require-returns,jsdoc/require-param
/**
 * this provides defaults for the data and functionality provided both in init.js and by mediawiki
 */
global.getGlobalAppMountingOptions = function ( provide = {}, directives = {}, mocks = {} ) {
	return global.getGlobalMediaWikiMountingOptions(
		{
			CONFIG_DATA: {},
			JSON_SCHEMA: {},
			PROVIDER_ID: 'SomeProvider',
			EDITOR_FORM_CONFIG: {},
			CAN_EDIT: true,
			WRITING_REPOSITORY: {
				writeConfigurationData: vi.fn(),
			},
			...provide,
		},
		directives,
		mocks,
	);
};

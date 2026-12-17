<?php

declare( strict_types = 1 );

namespace MediaWiki\Extension\CommunityConfiguration\Tests;

use Generator;
use MediaWiki\Extension\CommunityConfiguration\CommunityConfigurationServices;
use MediaWiki\Extension\CommunityConfiguration\Specials\SpecialCommunityConfiguration;
use MediaWiki\Tests\Specials\SpecialPageTestBase;

/**
 * @covers \MediaWiki\Extension\CommunityConfiguration\Specials\SpecialCommunityConfiguration
 * @covers \MediaWiki\Extension\CommunityConfiguration\EditorCapabilities\DashboardEditorCapability
 * @group Database
 */
class SpecialCommunityConfigurationTest extends SpecialPageTestBase {
	private const PROVIDER_ID = 'CommunityFeatureOverrides';
	private const SKIPPED_PROVIDER_ID = 'CommunityFeatureData';
	private const NO_VALIDATION_PROVIDER_ID = 'NoValidationData';
	private const STATIC_PROVIDER_ID = 'StaticData';
	private const CONFIG_PAGE_TITLE = 'MediaWiki:CommunityFeatureOverrides.json';

	/**
	 * List of providers that cannot be edited by GenericFormEditorCapability.
	 */
	private const UNEDITABLE_PROVIDERS = [ self::SKIPPED_PROVIDER_ID ];
	private const PROVIDERS = [
		self::PROVIDER_ID => [
			'store' => [
				'type' => 'wikipage',
				'args' => [ self::CONFIG_PAGE_TITLE ],
			],
			'validator' => [
				'type' => 'jsonschema',
				'args' => [ JsonConfigSchemaForTesting::class ],
			],
			'type' => 'mw-config',
		],
		self::SKIPPED_PROVIDER_ID => [
			'store' => [
				'type' => 'wikipage',
				'args' => [ 'MediaWiki:CommunityFeatureData.json' ],
			],
			'validator' => [
				'type' => 'jsonschema',
				'args' => [ JsonSchemaForTesting::class ],
			],
			'type' => 'data',
			'options' => [
				'excludeFromUI' => true,
			],
		],
		self::NO_VALIDATION_PROVIDER_ID => [
			'store' => [
				'type' => 'wikipage',
				'args' => [ 'MediaWiki:NoValidationData.json' ],
			],
			'validator' => [
				'type' => 'noop-with-schema',
			],
			'type' => 'data',
		],
		self::STATIC_PROVIDER_ID => [
			'store' => [
				'type' => 'static',
				'args' => [ [
					'Foo' => 42,
				] ],
			],
			'validator' => [
				'type' => 'noop-with-schema',
			],
			'type' => 'data',
		],
	];

	protected function setUp(): void {
		parent::setUp();

		$this->overrideConfigValues( [
			'CommunityConfigurationValidators' => array_merge(
				$this->getServiceContainer()->getMainConfig()->get( 'CommunityConfigurationValidators' ),
				[
					'noop-with-schema' => [
						'class' => NoopValidatorWithSchemaForTesting::class,
						'services' => [],
					],
				]
			),
			'CommunityConfigurationProviders' => self::PROVIDERS,
		] );
	}

	protected function newSpecialPage(): SpecialCommunityConfiguration {
		$ccServices = CommunityConfigurationServices::wrap( $this->getServiceContainer() );
		return new SpecialCommunityConfiguration(
			$ccServices->getEditorCapabilityFactory(),
			$ccServices->getConfigurationProviderFactory()
		);
	}

	public static function provideEditableProviderIds(): Generator {
		foreach ( self::PROVIDERS as $providerId => $providerSpec ) {
			if ( in_array( $providerId, self::UNEDITABLE_PROVIDERS ) ) {
				continue;
			}
			yield $providerId . ' (no subpage)' => [ $providerId, null ];
			yield $providerId . ' (has subpage)' => [ $providerId, 'foo' ];
		}
	}

	/**
	 * @param string $providerId
	 * @param string|null $subpage
	 * @dataProvider provideEditableProviderIds
	 */
	public function testExecuteEditor( string $providerId, ?string $subpage ): void {
		[ $output ] = $this->executeSpecialPage(
			$subpage === null ?
				$providerId :
				$providerId . '/' . $subpage
		);

		$this->assertStringContainsString(
			"<p>(communityconfiguration-summary)\n</p>",
			$output,
			"Shows the summary message"
		);
		$this->assertStringContainsString(
			'<div id="ext-communityConfiguration-app-root"></div>',
			$output,
			'Shows the anchor to load the vue editor'
		);
	}

	public function testShowDashboard(): void {
		[ $output ] = $this->executeSpecialPage( null );

		foreach ( self::PROVIDERS as $providerId => $providerSpec ) {
			if ( $providerId === self::SKIPPED_PROVIDER_ID ) {
				continue;
			}
			$this->assertMatchesRegularExpression(
				'/<a [^>]+>\(communityconfiguration-' . preg_quote( strtolower( $providerId ) ) . '-title\)<\/a>/',
				$output,
				'Shows the box for the normal provider'
			);
		}

		$this->assertStringNotContainsString(
			'(communityconfiguration-' . strtolower( self::SKIPPED_PROVIDER_ID ) . '-title)',
			$output,
			'Does not show the box for the skipped provider'
		);
	}

	public function testFrenchTitleParsesCorrectly(): void {
		[ $output ] = $this->executeSpecialPage( subPage: null, language: 'fr' );

		$this->assertStringNotContainsString( '&amp;#160;', $output,
			message: 'Does not show a parsing error for unbreakable space' );
	}

	public function testSkippedProviderNotFoundError() {
		[ $output ] = $this->executeSpecialPage( self::SKIPPED_PROVIDER_ID );

		$this->assertStringContainsString(
			'<p class="error">(communityconfiguration-provider-not-found: ' . self::SKIPPED_PROVIDER_ID . ')</p>',
			$output,
			'Shows error message when trying to access a skipped provider'
		);
	}

	public function testProviderNotFoundError() {
		[ $output ] = $this->executeSpecialPage( 'NotExistingProvider' );

		$this->assertStringContainsString(
			'<p class="error">(communityconfiguration-provider-not-found: NotExistingProvider)</p>',
			$output,
			'Shows error message when trying to access a non-existing provider'
		);
	}

	public function testDoesWrites() {
		$this->assertTrue( $this->newSpecialPage()->doesWrites() );
	}
}

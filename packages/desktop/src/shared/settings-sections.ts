/** The sections of the Settings dialog. Apart from the protocol so the catalogue can list them without a cycle. */
export const SETTINGS_SECTIONS = [
	'models',
	'usage',
	'general',
	'appearance',
	'your-namzu',
	'capabilities',
	'computer-use',
	'notifications',
	'privacy',
	'plugins',
	'projects',
	'terminal',
	'keyboard',
	'desktop',
	'about',
] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

export function isSettingsSection(value: unknown): value is SettingsSection {
	return typeof value === 'string' && (SETTINGS_SECTIONS as readonly string[]).includes(value)
}

/** Where an id from an older version of the dialog now lives, and the row to land on. */
export interface SectionRedirect {
	section: SettingsSection
	/** The row the old page's contents moved to, when the page was split. */
	focusId?: string
}

/**
 * Section ids a saved link, a stored "last section" or an older call site may still carry. Every
 * entry point that accepts a section goes through `resolveSettingsSection`, so none of them breaks.
 */
export const LEGACY_SECTION_REDIRECTS: Readonly<Record<string, SectionRedirect>> = {
	// The old Extensions page is the Extensions chip of Plugins.
	extensions: { section: 'plugins', focusId: 'plugins-extensions' },
	agent: { section: 'your-namzu' },
	tools: { section: 'capabilities' },
	telemetry: { section: 'privacy', focusId: 'cfg-telemetry-sessionExport-destination' },
	updates: { section: 'desktop', focusId: 'version' },
	speech: { section: 'desktop', focusId: 'voice' },
}

/** A section id, new or old, as the section to show; anything else opens General. */
export function resolveSettingsSection(value: unknown): SectionRedirect {
	if (isSettingsSection(value)) return { section: value }
	if (typeof value === 'string' && Object.hasOwn(LEGACY_SECTION_REDIRECTS, value))
		return LEGACY_SECTION_REDIRECTS[value] as SectionRedirect
	return { section: 'general' }
}

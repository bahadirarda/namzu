import { type CatalogueEntry, catalogueEntry } from '../shared/settings-catalogue.js'
import { SETTINGS_PAGES } from '../shared/settings-placement.js'
import { DEFAULT_DESKTOP_SETTINGS, type DesktopSettings } from '../shared/settings-protocol.js'
import { useInterfaceFont } from './interface-font.js'
import { Button } from './ui/button.js'
import type { ConfigSettingsControls } from './use-config-settings.js'
import type { DesktopSettingsControls } from './use-desktop-settings.js'

/** The Appearance rows the app keeps itself; a row added to the page is put back with the rest. */
const APPEARANCE_ENTRIES: readonly CatalogueEntry[] = SETTINGS_PAGES.appearance
	.flatMap((block) => block.ids ?? [])
	.map(catalogueEntry)
const APPEARANCE_PATHS: readonly string[] = SETTINGS_PAGES.appearance.flatMap(
	(block) => block.paths ?? [],
)

/** The saved values on the Appearance page that are not the shipped ones, as one patch back. */
export function changedAppearance(saved: DesktopSettings | undefined): Partial<DesktopSettings> {
	if (!saved) return {}
	const patch: Record<string, unknown> = {}
	for (const entry of APPEARANCE_ENTRIES) {
		if (entry.owner !== 'desktop') continue
		const key = entry.key as keyof DesktopSettings
		if (saved[key] !== DEFAULT_DESKTOP_SETTINGS[key]) patch[key] = DEFAULT_DESKTOP_SETTINGS[key]
	}
	return patch as Partial<DesktopSettings>
}

/**
 * Puts the look back in one press. Drawn only while something on the page differs from how Namzu
 * ships. Light or dark is the person's theme, not part of the look, and stays.
 */
export function AppearanceReset({
	settings,
	config,
}: {
	settings: DesktopSettingsControls
	config: ConfigSettingsControls
}) {
	const [interfaceFont, setInterfaceFont] = useInterfaceFont()
	const patch = changedAppearance(settings.settings)
	const paths = APPEARANCE_PATHS.filter((path) =>
		config.view?.settings.some((state) => state.path === path && state.set),
	)
	const desktop = Object.keys(patch).length > 0
	if (!desktop && interfaceFont === 'app' && paths.length === 0) return null
	return (
		<Button
			type="button"
			variant="ghost"
			size="sm"
			onClick={() => {
				if (desktop) void settings.change(patch)
				if (interfaceFont !== 'app') setInterfaceFont('app')
				for (const path of paths) {
					config.discard(path)
					void config.change(path)
				}
			}}
		>
			Reset to default
		</Button>
	)
}

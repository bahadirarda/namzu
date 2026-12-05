import { DESKTOP_KEYED_ENTRIES } from '../shared/settings-catalogue.js'
import type { DesktopSettings } from '../shared/settings-protocol.js'
import { DefaultButton } from './default-button.js'
import { Switch } from './settings-row.js'
import type { DesktopSettingsControls } from './use-desktop-settings.js'

/** The value a switch holds with nothing saved, as the catalogue states it. */
export function shippedSwitchDefault(key: keyof DesktopSettings): boolean | undefined {
	const entry = DESKTOP_KEYED_ENTRIES.find((item) => item.key === key)
	return typeof entry?.default === 'boolean' ? entry.default : undefined
}

/**
 * A switch for a setting the app itself owns, with the same way back to the default as the rows
 * the engine describes: the button sits beside the switch and keeps its place when it is not
 * needed, so the row does not change height when the switch moves.
 */
export function AppSwitch({
	settings,
	settingKey,
	label,
	checked,
	disabled,
	onChange,
}: {
	settings: DesktopSettingsControls
	settingKey: keyof DesktopSettings
	label: string
	checked: boolean
	disabled?: boolean
	onChange: (value: boolean) => void
}) {
	const shipped = shippedSwitchDefault(settingKey)
	const saved = settings.settings?.[settingKey]
	const away = shipped !== undefined && typeof saved === 'boolean' && saved !== shipped
	return (
		<div className="settings-config-control" data-inline="">
			{shipped !== undefined && (
				<DefaultButton
					label={label}
					defaultText={shipped ? 'On' : 'Off'}
					idle={!away || Boolean(disabled)}
					onClick={() => void settings.change({ [settingKey]: shipped })}
				/>
			)}
			<Switch label={label} checked={checked} disabled={disabled} onChange={onChange} />
		</div>
	)
}

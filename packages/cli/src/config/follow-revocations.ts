import {
	type CapabilityConfig,
	type HostCapabilityOptions,
	computerUseEnabled,
} from './session-options.js'

/**
 * The options of a run that keeps the settings it was launched with, except where the person takes
 * something back while it runs: computer use switched off, or a name added to Denied apps. `reload`
 * reads the files again; a switch that cannot be read then is off, and no name comes off the list.
 */
export function followRevocations(
	options: HostCapabilityOptions,
	reload: () => CapabilityConfig,
): HostCapabilityOptions {
	const launched = options.computerUseSwitch
	if (!launched) return options
	const denied = new Set(options.deniedComputerApps ?? [])
	return {
		...options,
		computerUseSwitch: () => {
			try {
				return launched() && computerUseEnabled(reload())
			} catch {
				return false
			}
		},
		readDeniedComputerApps: () => {
			try {
				for (const app of reload().computerUse?.deniedApps ?? []) denied.add(app)
			} catch {
				// The names already known stay.
			}
			return [...denied]
		},
	}
}

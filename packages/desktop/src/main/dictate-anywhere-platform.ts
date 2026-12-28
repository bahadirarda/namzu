import {
	type DictationHelper,
	MAC_HOLD_KEYS,
	type MacHoldKey,
	WINDOWS_HOLD_KEYS,
	type WindowsHoldKey,
	createMacDictationHelper,
	createWindowsDictationHelper,
	watchMacHoldKey,
	watchWindowsHoldKey,
} from '@namzu/computer-use'

/**
 * Which helper speaking into any app uses on each system. The flow, its pill and its held key are
 * one; only what asks the system differs: the Mac helper, or the native Windows one.
 */

export type DictationHoldKey = MacHoldKey | WindowsHoldKey

export interface DictationSystem {
	readonly platform: NodeJS.Platform
	/** The Mac helper's environment. */
	env(): NodeJS.ProcessEnv
	/** The native Windows helper's executable; undefined where there is none. */
	executable(): string | undefined
	readonly version?: string
}

/** Speaking into another app is on the Mac and on Windows. */
export function dictates(platform: NodeJS.Platform): boolean {
	return platform === 'darwin' || platform === 'win32'
}

/** The saved held key, where this system can watch it. */
export function holdKeyOf(
	platform: NodeJS.Platform,
	saved: string | undefined,
): DictationHoldKey | undefined {
	if (platform === 'darwin') return MAC_HOLD_KEYS.find((key) => key === saved)
	if (platform === 'win32') return WINDOWS_HOLD_KEYS.find((key) => key === saved)
	return undefined
}

/** Undefined where there is no helper. Nothing is built or started until the first question. */
export function createDictationHelper(system: DictationSystem): DictationHelper | undefined {
	if (system.platform === 'darwin') return createMacDictationHelper({ env: system.env() })
	if (system.platform !== 'win32') return undefined
	const executable = system.executable()
	return executable
		? createWindowsDictationHelper({
				executable,
				...(system.version ? { cliVersion: system.version } : {}),
			})
		: undefined
}

/** Watches the one held key until the returned function is called; undefined where it cannot. */
export function watchDictationKey(
	system: DictationSystem,
	chosen: DictationHoldKey,
	said: { down(): void; up(): void; other(): void; ended(): void },
): (() => void) | undefined {
	if (system.platform === 'darwin') {
		const key = MAC_HOLD_KEYS.find((offered) => offered === chosen)
		return key ? watchMacHoldKey({ env: system.env(), key, ...said }) : undefined
	}
	const key = WINDOWS_HOLD_KEYS.find((offered) => offered === chosen)
	const executable = system.platform === 'win32' ? system.executable() : undefined
	return key && executable ? watchWindowsHoldKey({ executable, key, ...said }) : undefined
}

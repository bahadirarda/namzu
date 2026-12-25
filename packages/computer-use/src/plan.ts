/**
 * What {@link SubprocessComputerUseHost.initialize} can be expected to find, without starting
 * anything: no helper, driver or PowerShell process, no download and no build. Programs on PATH and
 * the environment are all that is read.
 *
 * A host that describes computer use to a model before anything needs it builds the tool from this,
 * and starts the real host at the first call. What only a start can tell (a missing permission, a
 * driver that could not be fetched, a desktop that does not answer) is not guessed here: the started
 * host says it.
 */

import type { ComputerUseCapabilities, ComputerUseHost } from '@namzu/sdk'
import { SubprocessComputerUseHost } from './SubprocessComputerUseHost.js'
import { a11yDisabledByEnv } from './a11y/windows.js'
import { cuaDriverCapabilities } from './adapters/cua-driver/adapter.js'
import { plannedDarwinCapabilities } from './adapters/darwin.js'
import { plannedWaylandCapabilities } from './adapters/linux-wayland.js'
import { plannedX11Capabilities } from './adapters/linux-x11.js'
import { nativeWin32Capabilities } from './adapters/win32-native.js'
import { powerShellCapabilities } from './adapters/win32-powershell.js'
import { findOnPath, resolveOcrEngine } from './grounding/engine.js'
import type { HelperOcr } from './grounding/ocr.js'
import { nativeHelperDisabled, resolveNativeHelper } from './native/env.js'
import { nativeHelperAsset } from './native/provision.js'

export interface PlanComputerUseHostOptions {
	readonly env?: NodeJS.ProcessEnv
	readonly platform?: NodeJS.Platform
}

/** Stands for the Windows helper's text engine, which is only asked once the helper runs. */
const UNSTARTED_HELPER_OCR: HelperOcr = {
	canOcr: false,
	ocrFile: async () => {
		throw new Error('The computer helper has not started.')
	},
}

async function planned(
	displayServer: ComputerUseCapabilities['displayServer'],
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
): Promise<ComputerUseCapabilities | undefined> {
	const controls = !a11yDisabledByEnv(env)
	// PATH is read here and no program is run: an ordinary message waits for this.
	const has = async (name: string) => (await findOnPath(name, env, platform)) !== undefined
	switch (displayServer) {
		case 'darwin':
			return plannedDarwinCapabilities(controls, has)
		case 'x11':
			return plannedX11Capabilities(controls, env, has)
		case 'wayland':
			return plannedWaylandCapabilities(controls, has)
		case 'win32': {
			// The same order as `Win32Adapter.create`: the driver unless it is turned off, else the
			// native helper where there is one to use, else PowerShell.
			if (!/^(off|0|false|no|none)$/i.test(env.NAMZU_CUA_DRIVER?.trim() ?? ''))
				return cuaDriverCapabilities(true)
			const wsl = !!(env.WSL_DISTRO_NAME || env.WSL_INTEROP)
			// The managed helper is there to be fetched only where a release pins one.
			const native =
				resolveNativeHelper(undefined, env) !== undefined ||
				(!nativeHelperDisabled(env) &&
					platform === 'win32' &&
					!wsl &&
					nativeHelperAsset(process.arch) !== undefined)
			return native ? nativeWin32Capabilities() : powerShellCapabilities()
		}
		case 'unknown':
			return undefined
	}
}

/**
 * A host with the capabilities this machine is expected to have, for building the tool's definition.
 * It runs nothing: every action on it throws, as on a host that was never initialised.
 */
export async function planComputerUseHost(
	options: PlanComputerUseHostOptions = {},
): Promise<ComputerUseHost> {
	const env = options.env ?? process.env
	const platform = options.platform ?? process.platform
	const host = new SubprocessComputerUseHost(options)
	let capabilities = await planned(host.capabilities.displayServer, env, platform)
	if (capabilities?.windowCapture === true) {
		const marks = await resolveOcrEngine({
			platform,
			env,
			...(!a11yDisabledByEnv(env) ? { helper: UNSTARTED_HELPER_OCR } : {}),
		}).catch(() => undefined)
		if (marks) capabilities = Object.freeze({ ...capabilities, ocrMarks: true })
	}
	if (!capabilities) return host
	return Object.create(host, {
		capabilities: { value: capabilities, enumerable: true },
	}) as SubprocessComputerUseHost
}

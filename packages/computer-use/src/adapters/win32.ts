import type { AccessibilityBackend } from '../a11y/interface.js'
import { guardForeground } from '../foreground/guard.js'
import type { ForegroundLadder } from '../foreground/ladder.js'
import { windowsPathFor } from '../foreground/windows.js'
import { nativeHelperDisabled, resolveNativeHelper } from '../native/env.js'
import type { NativeWinProcessOptions } from '../native/process.js'
import { type ResolveNativeHelperOptions, resolveManagedNativeHelper } from '../native/provision.js'
import type { Presence } from '../presence/presence.js'
import { CuaDriverAdapter } from './cua-driver/adapter.js'
import {
	CUA_DRIVER_RELEASE,
	type ResolveCuaDriverOptions,
	resolveCuaDriver,
} from './cua-driver/provision.js'
import { type Adapter, AdapterUnavailableError } from './types.js'
import { NativeWin32Adapter } from './win32-native.js'
import { Win32PowerShellAdapter } from './win32-powershell.js'
import { guardSecureFields } from './win32-secure.js'
import { type WslProbes, isWsl, realWslProbes, wslChildEnv } from './wsl.js'

/**
 * Which Windows backend drives the desktop.
 *
 * - `auto` (the default): cua-driver — the pinned build, downloaded and
 *   checked on first use — and, when it cannot be had or does not answer,
 *   the per-action path, with the reason on `fallbackReason`.
 * - `cua-driver`: cua-driver or nothing; its failure is the adapter's.
 * - `powershell`: never cua-driver.
 *
 * The per-action path is the native helper (`namzu-native`) when one is
 * configured (`NAMZU_NATIVE_HELPER`, or the `helper` option) and PowerShell
 * otherwise. With a helper configured there is no PowerShell fallback: a
 * helper that does not start is an error, not a reason to run scripts.
 *
 * On Windows itself, with no helper configured and none turned off
 * (`NAMZU_NATIVE_HELPER=off`), the helper is the signed build pinned in
 * `native/provision.ts`, downloaded once and checked; when none is published,
 * or the download or a check fails, PowerShell is the fallback with the reason.
 */
export type Win32Backend = 'auto' | 'cua-driver' | 'powershell'

export interface Win32AdapterOptions {
	readonly backend?: Win32Backend
	/** An existing `cua-driver.exe` to run instead of the pinned build. */
	readonly cuaDriverPath?: string
	/** Where the pinned build is kept. Default `<NAMZU_HOME>/computer-use/cua-driver/<version>`. */
	readonly cacheDir?: string
	/** Download the pinned build when it is missing. Default true. */
	readonly download?: boolean
	/** Told once, in plain words, before the pinned build is downloaded. */
	readonly onNotice?: (notice: string) => void
	/** Takes what is only true while a download runs; {@link onNotice} takes it when absent. */
	readonly onProgress?: (notice: string) => void
	/**
	 * The path of the native helper, `namzu-native.exe`. Default: the
	 * `NAMZU_NATIVE_HELPER` variable. Set, the helper is the per-action path and
	 * PowerShell is never started for display input or capture.
	 */
	readonly helper?: string
	/** Where the helper writes its pictures. Default: a private temporary directory. */
	readonly captureDir?: string
	readonly env?: NodeJS.ProcessEnv
	readonly platform?: NodeJS.Platform
	/**
	 * Where input that can only be delivered in the foreground goes: through
	 * the idle gate, the screen lease and a restore. Absent, display input and
	 * `focusWindow` act at once, as before.
	 */
	readonly foreground?: ForegroundLadder
	/** The agent cursor and window border shown while a window is operated. Absent, none. */
	readonly presence?: Presence
	/** The resident accessibility host the driver backend serves its window list from. Absent, the driver does. */
	readonly a11y?: AccessibilityBackend
	/**
	 * Gives the start up: a download is stopped, no program is started, no other backend is tried,
	 * and `create` rejects. It has no say over the adapter once `create` has returned.
	 */
	readonly signal?: AbortSignal
	/** For tests. */
	readonly wslProbes?: WslProbes
	/** For tests. */
	readonly resolve?: typeof resolveCuaDriver
	/** For tests: the managed helper's resolver (the pinned download on a Windows CLI). */
	readonly resolveManagedHelper?: typeof resolveManagedNativeHelper
	/** For tests: starts the native helper's process. */
	readonly spawnHelper?: NativeWinProcessOptions['spawnHelper']
	/** For tests. */
	readonly createCuaDriverAdapter?: (
		options: ConstructorParameters<typeof CuaDriverAdapter>[0],
	) => Adapter
}

/** Variables cua-driver reads that this adapter sets for it. */
const CUA_DRIVER_SETTINGS = {
	// Default-on product telemetry: off.
	CUA_DRIVER_RS_TELEMETRY_ENABLED: '0',
	// The release check against GitHub: off; this package pins the build.
	CUA_DRIVER_RS_UPDATE_CHECK: '0',
} as const

/** Variable names never handed to a third-party program. */
const SECRET_NAME = /(API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)/i

/**
 * The environment cua-driver runs with: the caller's minus anything named
 * like a secret, plus {@link CUA_DRIVER_SETTINGS}; under WSL, with a working
 * `WSL_INTEROP` and the settings forwarded through `WSLENV`.
 */
export function cuaDriverEnvironment(
	env: NodeJS.ProcessEnv,
	wsl: boolean,
	probes: WslProbes = realWslProbes,
): NodeJS.ProcessEnv {
	const base: NodeJS.ProcessEnv = {}
	for (const [name, value] of Object.entries(env)) {
		if (!SECRET_NAME.test(name)) base[name] = value
	}
	Object.assign(base, CUA_DRIVER_SETTINGS)
	return wsl ? wslChildEnv(base, Object.keys(CUA_DRIVER_SETTINGS), probes) : base
}

/** The environment the native helper runs with: the caller's minus anything named like a secret; under WSL, with a working `WSL_INTEROP`. */
export function nativeHelperEnvironment(
	env: NodeJS.ProcessEnv,
	wsl: boolean,
	probes: WslProbes = realWslProbes,
): NodeJS.ProcessEnv {
	const base: NodeJS.ProcessEnv = {}
	for (const [name, value] of Object.entries(env)) {
		if (!SECRET_NAME.test(name)) base[name] = value
	}
	return wsl ? wslChildEnv(base, [], probes) : base
}

/**
 * `NAMZU_CUA_DRIVER`: `off` keeps cua-driver out (the PowerShell path);
 * a path names the `cua-driver.exe` to run instead of the pinned build.
 */
function fromEnvironment(env: NodeJS.ProcessEnv): { off: boolean; path?: string } {
	const value = env.NAMZU_CUA_DRIVER?.trim()
	if (!value) return { off: false }
	if (/^(off|0|false|no|none)$/i.test(value)) return { off: true }
	return { off: false, path: value }
}

export class Win32Adapter {
	/** The Windows adapter for this host; see {@link Win32Backend}. */
	static async create(options: Win32AdapterOptions = {}): Promise<Adapter> {
		const env = options.env ?? process.env
		const platform = options.platform ?? process.platform
		const probes = options.wslProbes ?? realWslProbes
		const configured = fromEnvironment(env)
		const backend: Win32Backend = options.backend ?? (configured.off ? 'powershell' : 'auto')
		const ladder = options.foreground
		const guard = (adapter: Adapter): Adapter => {
			// Whatever sends the input, a password field takes none.
			const secured = guardSecureFields(adapter, options.a11y)
			return ladder ? guardForeground(secured, ladder) : secured
		}
		const progress = options.onProgress ?? options.onNotice
		const named = resolveNativeHelper(options.helper, env)
		// Nothing named, on Windows itself (not WSL, whose helper needs the Windows side): the
		// signed pinned helper, downloaded once. Without one the path stays PowerShell.
		let helper = named
		let managed = false
		let managedReason: string | undefined
		/** The native helper, else PowerShell: what pictures and acts without the driver. */
		const perActionAdapter = async (
			fallbackReason?: string,
			signal?: AbortSignal,
		): Promise<Adapter> => {
			signal?.throwIfAborted()
			if (!helper && options.helper === undefined && !nativeHelperDisabled(env)) {
				if (platform === 'win32' && !isWsl(env, platform, probes)) {
					const managedOptions: ResolveNativeHelperOptions = {
						env,
						...(progress ? { onDownload: progress } : {}),
						...(options.download === false ? { download: false } : {}),
						...(signal ? { signal } : {}),
					}
					const found = await (options.resolveManagedHelper ?? resolveManagedNativeHelper)(
						managedOptions,
					)
					if (found.kind === 'ready') {
						helper = found.path
						managed = true
					} else managedReason = found.reason
				}
			}
			signal?.throwIfAborted()
			if (helper) {
				const wsl = isWsl(env, platform, probes)
				try {
					return await NativeWin32Adapter.create({
						executable: helper,
						fallbackReason,
						env: nativeHelperEnvironment(env, wsl, probes),
						...(options.captureDir ? { captureDir: options.captureDir } : {}),
						...(wsl ? { toHelperPath: (path: string) => windowsPathFor(path, env) } : {}),
						...(options.spawnHelper ? { spawnHelper: options.spawnHelper } : {}),
					})
				} catch (error) {
					// A helper a person named that does not start is an error. The one Namzu fetched
					// itself is not worth a failed run: PowerShell is the fallback, with the reason.
					signal?.throwIfAborted()
					if (!managed) throw error
					managedReason = error instanceof Error ? error.message : String(error)
				}
			}
			return Win32PowerShellAdapter.create({
				env,
				platform,
				wslProbes: probes,
				fallbackReason: [fallbackReason, managedReason].filter(Boolean).join('; ') || undefined,
			})
		}
		const perAction = async (fallbackReason?: string) =>
			guard(await perActionAdapter(fallbackReason, options.signal))
		if (backend === 'powershell')
			return perAction(
				configured.off
					? 'Pinned driver disabled by environment'
					: 'Per-action backend selected explicitly',
			)

		const cuaDriverPath = options.cuaDriverPath ?? configured.path
		let adapter: Adapter | undefined
		try {
			const resolveOptions: ResolveCuaDriverOptions = {
				env,
				...(cuaDriverPath !== undefined ? { path: cuaDriverPath } : {}),
				...(env.NAMZU_CUA_DRIVER_BUNDLED?.trim()
					? { bundledPath: env.NAMZU_CUA_DRIVER_BUNDLED.trim() }
					: {}),
				...(options.cacheDir !== undefined ? { cacheDir: options.cacheDir } : {}),
				...(options.download !== undefined ? { download: options.download } : {}),
				...(progress ? { onDownload: progress } : {}),
				...(options.signal ? { signal: options.signal } : {}),
			}
			options.signal?.throwIfAborted()
			const resolved = await (options.resolve ?? resolveCuaDriver)(resolveOptions)
			options.signal?.throwIfAborted()
			const wsl = isWsl(env, platform, probes)
			const adapterOptions = {
				executable: resolved.path,
				env: cuaDriverEnvironment(env, wsl, probes),
				...(resolved.source === 'configured' ? {} : { version: CUA_DRIVER_RELEASE.version }),
				...(ladder ? { foreground: ladder } : {}),
				...(options.presence ? { presence: options.presence } : {}),
				...(options.a11y ? { a11y: options.a11y } : {}),
				// The driver pictures the primary display only; another one is shown and clicked without
				// it, by what would do everything where there is no driver.
				otherDisplays: () => perActionAdapter(),
			}
			adapter = options.createCuaDriverAdapter
				? options.createCuaDriverAdapter(adapterOptions)
				: new CuaDriverAdapter(adapterOptions)
			// Starts the driver and proves it reaches the desktop.
			await adapter.getDisplayGeometry()
			options.signal?.throwIfAborted()
			// Read the displays behind the start, so that the first picture does not wait to name them.
			void adapter.listDisplays?.().catch(() => undefined)
			return guard(adapter)
		} catch (error) {
			await adapter?.dispose?.().catch(() => undefined)
			// Given up, not broken: no fallback is started for a start nobody waits for.
			options.signal?.throwIfAborted()
			const reason = error instanceof Error ? error.message : String(error)
			if (backend === 'cua-driver') {
				throw new AdapterUnavailableError(`Win32Adapter: cua-driver is not usable: ${reason}`)
			}
			return perAction(reason)
		}
	}
}

/**
 * Where Python is downloaded from, and exactly which files this engine accepts.
 *
 * Nothing is published yet, so `base` is undefined and no platform has a pin: nothing is ever
 * requested, and the engine says Python is not there. After a run of the runtime release workflow,
 * fill in `base` (the folder URL of that release) and each platform's `file`, `bytes` and `sha256`
 * from the manifest that run wrote. A download is used only when it matches them.
 */

/** One published archive (`.tar.gz`) of the runtime, for one platform. */
export interface PythonAsset {
	readonly file: string
	readonly bytes: number
	/** Hex SHA-256 of the archive. */
	readonly sha256: string
}

export interface PythonAssets {
	/** The `runtimeVersion` in the archives' `runtime.json`; also the folder it is installed in. */
	readonly runtimeVersion: string
	/** The folder URL the files are served from, or undefined while nothing is published. */
	readonly base: string | undefined
	/** Keyed by `<platform>-<arch>`, as `runtime.json` spells it: `darwin-arm64`. */
	readonly platforms: Readonly<Record<string, PythonAsset | undefined>>
}

export const PYTHON_ASSETS: PythonAssets = {
	runtimeVersion: '1.0.0',
	base: undefined,
	platforms: {},
}

export const BUNDLED_PYTHON_BROKEN =
	'This copy of Namzu comes with its own Python, but it is missing or damaged. Reinstall Namzu to repair it.'

export const RUNTIME_NOT_PUBLISHED =
	'Python is not published yet, so there is nothing to download. Nothing was installed.'

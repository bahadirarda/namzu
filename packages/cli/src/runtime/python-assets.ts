/**
 * Where Python is downloaded from, and exactly which files this engine accepts.
 *
 * The figures are those of the manifest the runtime release workflow published on the release
 * `base` names (`namzu-python-<runtimeVersion>-manifest.json`). A download is used only when it
 * matches them. A rebuild gives different hashes, so a new runtime is published under a new
 * `runtimeVersion` and all of them are filled in again from its manifest. A platform with no entry
 * has no download.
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
	/** The folder URL the files are served from, or undefined when there is no download at all. */
	readonly base: string | undefined
	/** Keyed by `<platform>-<arch>`, as `runtime.json` spells it: `darwin-arm64`. */
	readonly platforms: Readonly<Record<string, PythonAsset | undefined>>
}

export const PYTHON_ASSETS: PythonAssets = {
	runtimeVersion: '1.0.0',
	base: 'https://github.com/bahadirarda/namzu/releases/download/runtime-v1.0.0',
	platforms: {
		'darwin-arm64': {
			file: 'namzu-python-1.0.0-darwin-arm64.tar.gz',
			bytes: 88_694_342,
			sha256: 'f10b19fff404d35700f31d42e9573112d62b1c25fb6bb7cdd8b8e9bbc2031af7',
		},
		'darwin-x64': {
			file: 'namzu-python-1.0.0-darwin-x64.tar.gz',
			bytes: 89_490_774,
			sha256: '2e978e22426c349e81da141917e56e4e06e8f38e81fe3a3cb2b2ca669ef696a5',
		},
		'linux-x64': {
			file: 'namzu-python-1.0.0-linux-x64.tar.gz',
			bytes: 98_136_061,
			sha256: 'd1fb2764940419ca241a1bc36648fc3f68ecb7cdf032b574382b04f829df1934',
		},
		'win32-arm64': {
			file: 'namzu-python-1.0.0-win32-arm64.tar.gz',
			bytes: 67_738_232,
			sha256: '2b4087651ea8b2a4b6b28f705f740c6814bfd4e61259a4fd7de2a8d188477b69',
		},
		'win32-x64': {
			file: 'namzu-python-1.0.0-win32-x64.tar.gz',
			bytes: 76_458_785,
			sha256: '609e5f4ad93955bc6481035bf487053746d2ea593d4509944c95e77e32986714',
		},
	},
}

export const BUNDLED_PYTHON_BROKEN =
	'This copy of Namzu comes with its own Python, but it is missing or damaged. Reinstall Namzu to repair it.'

export const RUNTIME_NOT_PUBLISHED =
	'Python is not published yet, so there is nothing to download. Nothing was installed.'

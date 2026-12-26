import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, posix, relative, resolve, win32 } from 'node:path'

/** A document runtime folder that passed validation. */
export interface PythonRuntime {
	root: string
	interpreter: string
	binDir: string
	runtimeVersion: string
	pythonVersion: string
	source: 'env' | 'home' | 'desktop'
}

export interface FindPythonRuntimeOptions {
	env?: NodeJS.ProcessEnv
	home?: string
	platform?: NodeJS.Platform
	arch?: string
	/** Skip the 60 s per-process cache. Tests that build their own folders use it. */
	fresh?: boolean
}

const CACHE_MS = 60_000
const cache = new Map<string, { at: number; value: Promise<PythonRuntime | undefined> }>()

/** Dotted-number comparison; a part that is not a number counts as 0. */
export function compareRuntimeVersions(a: string, b: string): number {
	const left = a.split('.').map((part) => Number.parseInt(part, 10) || 0)
	const right = b.split('.').map((part) => Number.parseInt(part, 10) || 0)
	for (let i = 0; i < Math.max(left.length, right.length); i++) {
		const diff = (left[i] ?? 0) - (right[i] ?? 0)
		if (diff !== 0) return diff
	}
	return 0
}

function isVersionFolder(name: string): boolean {
	return /^\d+(\.\d+)*$/.test(name)
}

async function validate(
	root: string,
	source: PythonRuntime['source'],
	platformKey: string,
	platform: NodeJS.Platform,
): Promise<PythonRuntime | undefined> {
	try {
		const manifest = JSON.parse(await readFile(resolve(root, 'runtime.json'), 'utf8')) as Record<
			string,
			unknown
		>
		if (manifest.schema !== 1) return undefined
		if (manifest.platform !== platformKey) return undefined
		const { runtimeVersion, pythonVersion, interpreter } = manifest
		if (typeof runtimeVersion !== 'string' || runtimeVersion === '') return undefined
		if (typeof pythonVersion !== 'string' || pythonVersion === '') return undefined
		if (typeof interpreter !== 'string' || interpreter === '') return undefined
		if (isAbsolute(interpreter) || win32.isAbsolute(interpreter)) return undefined
		const rootPath = resolve(root)
		const file = resolve(rootPath, interpreter)
		const inside = relative(rootPath, file)
		if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) return undefined
		const entry = await lstat(file)
		if (entry.isSymbolicLink()) {
			// A POSIX interpreter is often a link to the versioned binary; it must
			// still end at a regular file inside the folder.
			const real = await realpath(file)
			const realInside = relative(await realpath(rootPath), real)
			if (realInside === '' || realInside.startsWith('..') || isAbsolute(realInside))
				return undefined
			if (!(await lstat(real)).isFile()) return undefined
		} else if (!entry.isFile()) {
			return undefined
		}
		const dirname = platform === 'win32' ? win32.dirname : posix.dirname
		return {
			root: rootPath,
			interpreter: file,
			binDir: dirname(file),
			runtimeVersion,
			pythonVersion,
			source,
		}
	} catch {
		return undefined
	}
}

async function versionsIn(folder: string): Promise<{ name: string; root: string }[]> {
	try {
		return (await readdir(folder))
			.filter(isVersionFolder)
			.map((name) => ({ name, root: resolve(folder, name) }))
	} catch {
		return []
	}
}

/**
 * The newest valid version under `folder` or under its `<platform>-<arch>` folder, where a runtime
 * goes when one of another platform already has the version's own folder.
 */
async function newestUnder(
	folder: string,
	platformKey: string,
	platform: NodeJS.Platform,
): Promise<PythonRuntime | undefined> {
	const ordered = [
		...(await versionsIn(folder)),
		...(await versionsIn(resolve(folder, platformKey))),
	].sort((a, b) => compareRuntimeVersions(b.name, a.name))
	for (const { root } of ordered) {
		const found = await validate(root, 'home', platformKey, platform)
		if (found) return found
	}
	return undefined
}

function desktopCandidates(
	platform: NodeJS.Platform,
	home: string,
	env: NodeJS.ProcessEnv,
): string[] {
	if (platform === 'win32') {
		const local = env.LOCALAPPDATA ?? win32.join(home, 'AppData', 'Local')
		return ['Namzu', 'namzu'].map((dir) =>
			win32.join(local, 'Programs', dir, 'resources', 'runtime', 'python'),
		)
	}
	if (platform === 'darwin') return ['/Applications/Namzu.app/Contents/Resources/runtime/python']
	return [
		'/opt/Namzu/resources/runtime/python',
		posix.join(home, '.local', 'share', 'namzu-desktop', 'resources', 'runtime', 'python'),
	]
}

async function find(options: FindPythonRuntimeOptions): Promise<PythonRuntime | undefined> {
	const env = options.env ?? process.env
	const platform = options.platform ?? process.platform
	const platformKey = `${platform}-${options.arch ?? process.arch}`
	const home = options.home ?? homedir()

	const fromEnv = env.NAMZU_PYTHON_RUNTIME
	if (fromEnv) {
		const found = await validate(fromEnv, 'env', platformKey, platform)
		if (found) return found
	}
	const fromHome = await newestUnder(
		resolve(home, '.namzu', 'runtimes', 'python'),
		platformKey,
		platform,
	)
	if (fromHome) return fromHome
	for (const candidate of desktopCandidates(platform, home, env)) {
		const found = await validate(candidate, 'desktop', platformKey, platform)
		if (found) return found
	}
	return undefined
}

/**
 * The document runtime on this machine, or undefined. Checks, in order:
 * `NAMZU_PYTHON_RUNTIME`, the newest valid `~/.namzu/runtimes/python/<version>`
 * or `.../python/<platform>-<arch>/<version>`, then a Desktop install. A folder counts only with a readable `runtime.json`
 * (schema 1), the host's platform and an interpreter file inside the folder.
 * The answer is cached for 60 s per process.
 */
export function findPythonRuntime(
	options: FindPythonRuntimeOptions = {},
): Promise<PythonRuntime | undefined> {
	const key = JSON.stringify([
		options.env?.NAMZU_PYTHON_RUNTIME ?? (options.env ? '' : process.env.NAMZU_PYTHON_RUNTIME),
		options.home ?? '',
		options.platform ?? '',
		options.arch ?? '',
	])
	const now = Date.now()
	const hit = cache.get(key)
	if (!options.fresh && hit && now - hit.at < CACHE_MS) return hit.value
	const value = find(options)
	cache.set(key, { at: now, value })
	return value
}

/** Forget cached answers (tests, and after `runtime setup` installs one). */
export function clearPythonRuntimeCache(): void {
	cache.clear()
}

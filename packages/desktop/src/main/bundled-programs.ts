import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type {
	BundledProgramStatus,
	BundledProgramsStatus,
} from '../shared/bundled-programs-protocol.js'

/**
 * The programs an installed Desktop carries so a person installs nothing else. This is the app's copy
 * of `scripts/bundled-programs.mjs`, which the staging scripts and `check-packed.mjs` read; a test holds
 * the two lists to one another, so a program that is packed is also a row in Settings and the other way
 * round. The Python for documents has its own check and row (document-runtime.ts).
 */
export interface BundledProgram {
	id: string
	title: string
	purpose: string
	platforms: readonly NodeJS.Platform[]
	/** Files that must exist, relative to `<resources>`. */
	files: (platform: NodeJS.Platform) => string[]
}

export const CUA_DRIVER_FOLDER = 'computer-use/cua-driver'
export const CUA_DRIVER_FILE = 'cua-driver.exe'

export const BUNDLED_PROGRAMS: readonly BundledProgram[] = [
	{
		id: 'node',
		title: 'Node.js and npm',
		purpose: 'Runs tool servers and plugins.',
		platforms: ['win32', 'darwin', 'linux'],
		files: (platform) => [
			...(platform === 'win32'
				? ['node.cmd', 'npm.cmd', 'npx.cmd', 'namzu.cmd']
				: ['node', 'npm', 'npx']
			).map((name) => `toolchain/bin/${name}`),
			'toolchain/npm/package.json',
			'toolchain/npm/bin/npm-cli.js',
			'toolchain/npm/bin/npx-cli.js',
			'toolchain/npm/node_modules/semver/package.json',
		],
	},
	{
		id: 'git',
		title: 'Git',
		purpose: 'Fetches plugins and tracks changes in a project.',
		platforms: ['win32'],
		files: () => ['toolchain/git/cmd/git.exe'],
	},
	{
		id: 'shell',
		title: 'Command shell',
		purpose: 'Runs the commands the agent writes without asking for each one.',
		platforms: ['win32'],
		files: () => ['toolchain/git/usr/bin/sh.exe'],
	},
	{
		id: 'native-helper',
		title: 'Windows helper',
		purpose: 'Lets computer use read and drive the desktop.',
		platforms: ['win32'],
		files: () => ['native/namzu-native.exe'],
	},
	{
		id: 'cua-driver',
		title: 'Computer use driver',
		purpose: 'Clicks and types in other programs for computer use.',
		platforms: ['win32'],
		files: () => [`${CUA_DRIVER_FOLDER}/${CUA_DRIVER_FILE}`],
	},
]

export function bundledProgramsFor(platform: NodeJS.Platform): BundledProgram[] {
	return BUNDLED_PROGRAMS.filter((program) => program.platforms.includes(platform))
}

const NOT_FOUND = 'It was not found in this copy of Namzu. Reinstall Namzu to bring it back.'

export interface BundledProgramsInput {
	/** `process.resourcesPath`; undefined in a development run. */
	resourcesPath: string | undefined
	platform: NodeJS.Platform
	/** `app.isPackaged`. An unpacked app carries no programs of its own, so it lists none. */
	packaged: boolean
	exists?: (path: string) => boolean
}

/** One row per program the installed app carries: ready, or not working with the reason. */
export function bundledProgramsStatus(input: BundledProgramsInput): BundledProgramsStatus {
	if (!input.packaged || !input.resourcesPath) return { programs: [] }
	const { resourcesPath, platform } = input
	const exists = input.exists ?? existsSync
	const programs: BundledProgramStatus[] = bundledProgramsFor(platform).map((program) => {
		const missing = program.files(platform).filter((file) => !exists(join(resourcesPath, file)))
		const base = { id: program.id, title: program.title, purpose: program.purpose }
		return missing.length === 0
			? { ...base, state: 'ready' as const }
			: { ...base, state: 'unavailable' as const, reason: NOT_FOUND }
	})
	return { programs }
}

/** The packed driver's path on Windows when the file is there; undefined elsewhere or when it is not packed. */
export function packedCuaDriver(
	resourcesPath: string | undefined,
	platform: NodeJS.Platform = process.platform,
	exists: (path: string) => boolean = existsSync,
): string | undefined {
	if (platform !== 'win32' || !resourcesPath) return undefined
	const file = join(resourcesPath, CUA_DRIVER_FOLDER, CUA_DRIVER_FILE)
	return exists(file) ? file : undefined
}

/**
 * The engine's environment with `NAMZU_CUA_DRIVER_BUNDLED` pointing at the packed driver. The engine
 * checks it against its pinned hash before it runs it, and falls back to its own download when it does
 * not match. A value already set (not blank) wins; with no packed driver the environment is unchanged.
 */
export function withPackedCuaDriver(
	env: NodeJS.ProcessEnv,
	resourcesPath: string | undefined,
	platform: NodeJS.Platform = process.platform,
	exists: (path: string) => boolean = existsSync,
): NodeJS.ProcessEnv {
	if (env.NAMZU_CUA_DRIVER_BUNDLED?.trim()) return env
	const packed = packedCuaDriver(resourcesPath, platform, exists)
	return packed ? { ...env, NAMZU_CUA_DRIVER_BUNDLED: packed } : env
}

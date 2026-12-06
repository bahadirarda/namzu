// The programs an installed Desktop carries so a person installs nothing else: one list, read by the
// staging scripts, by check-packed.mjs (a missing file fails the build, not the first run) and, through
// the copy in src/main/bundled-programs.ts that a test holds to this one, by Settings.
//
// Every path is relative to `<resources>`. The Python the app carries for documents is not listed here:
// it has its own runtime.json check (checkPythonRuntime) and its own Settings row.

/** The folder that holds cua-driver, under `<resources>`. */
export const CUA_DRIVER_FOLDER = 'computer-use/cua-driver'

const ALL = ['win32', 'darwin', 'linux']

/**
 * id, the words Settings shows, the platforms that carry it, and the files that must be packed. The
 * shell is MinGit's own `usr/bin/sh.exe`: MinGit has no bash.exe, so the engine's command tool runs
 * lines in this POSIX shell instead of asking approval for every cmd.exe line.
 */
export const BUNDLED_PROGRAMS = [
	{
		id: 'node',
		title: 'Node.js and npm',
		purpose: 'Runs tool servers and plugins.',
		platforms: ALL,
		files: (platform) => [
			...(platform === 'win32' ? ['node.cmd', 'npm.cmd', 'npx.cmd', 'namzu.cmd'] : ['node', 'npm', 'npx']).map(
				(name) => `toolchain/bin/${name}`,
			),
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
		files: () => [`${CUA_DRIVER_FOLDER}/cua-driver.exe`],
	},
]

/** The programs a platform carries. */
export function programsFor(platform) {
	return BUNDLED_PROGRAMS.filter((program) => program.platforms.includes(platform))
}

/** Every file a platform's installer must carry for these programs, relative to `<resources>`. */
export function bundledFiles(platform) {
	return programsFor(platform).flatMap((program) => program.files(platform))
}

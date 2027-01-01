import { existsSync, lstatSync, statSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { Worker } from 'node:worker_threads'

/**
 * The tools an installed Desktop carries so nothing has to be installed by hand: a Node (the app's
 * own, run as Node), the npm and npx that go with it, and on Windows a portable Git. They live under
 * `<resources>/toolchain` (staged by `scripts/stage-toolchain.mjs`). This module decides, once per
 * engine start, which of them the engine gets on its PATH; the machine's own tools always win for
 * git, and for Node unless the person asked for the app's. On a Mac the PATH it plans on is the login
 * shell's (`mac-path.ts`).
 */

/** The oldest Node a machine's own is trusted with: the same line the engine itself needs. */
export const MIN_SYSTEM_NODE = { major: 22, minor: 13 } as const

/** The folder name under `<resources>`. */
export const TOOLCHAIN_FOLDER = 'toolchain'

export interface ToolchainLayout {
	root: string
	/** Shims for `node`, `npm` and `npx`. */
	bin: string
	/** Folder holding `git` (or `git.exe`) on Windows. */
	gitBin: string
	/** On a Mac, the folder of the `git` that stands before Apple's placeholder. */
	gitGuard: string
}

export function toolchainLayout(resourcesPath: string): ToolchainLayout {
	const root = join(resourcesPath, TOOLCHAIN_FOLDER)
	return {
		root,
		bin: join(root, 'bin'),
		gitBin: join(root, 'git', 'cmd'),
		gitGuard: join(root, 'git-guard'),
	}
}

/** `v22.13.1` (what `node --version` prints) as a number pair, or undefined when it is not a version. */
export function parseNodeVersion(output: string): { major: number; minor: number } | undefined {
	const match = /^v?(\d+)\.(\d+)\.\d+/.exec(output.trim())
	return match ? { major: Number(match[1]), minor: Number(match[2]) } : undefined
}

export function nodeIsNewEnough(output: string): boolean {
	const version = parseNodeVersion(output)
	if (!version) return false
	return (
		version.major > MIN_SYSTEM_NODE.major ||
		(version.major === MIN_SYSTEM_NODE.major && version.minor >= MIN_SYSTEM_NODE.minor)
	)
}

/** The PATH value of an environment, whichever way Windows spelled its name. */
export function pathKey(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
	if (platform !== 'win32') return 'PATH'
	return Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'Path'
}

/** The first file of `names` found in a PATH folder, as a full path, or undefined. */
export function findOnPath(
	names: readonly string[],
	pathValue: string | undefined,
	isFile: (path: string) => boolean,
): string | undefined {
	for (const folder of (pathValue ?? '').split(delimiter)) {
		if (!folder) continue
		for (const name of names) {
			const candidate = join(folder, name)
			if (isFile(candidate)) return candidate
		}
	}
	return undefined
}

// Homebrew's `node` is a link to the program, as most are outside Windows.
const regularFile = (path: string): boolean => {
	try {
		return (process.platform === 'win32' ? lstatSync(path) : statSync(path)).isFile()
	} catch {
		return false
	}
}

/**
 * The question, as a thread of its own asks it. Windows starts a program on the thread that asks, and a
 * virus scanner may look through all of `node.exe` first: on the main thread the window would wait.
 */
const ASK_VERSION = `
const { parentPort, workerData } = require('node:worker_threads')
require('node:child_process').execFile(
	workerData,
	['--version'],
	{ encoding: 'utf8', timeout: 3000, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } },
	(error, output) => parentPort.postMessage(error ? undefined : output),
)
`

const versions = new Map<string, Promise<string | undefined>>()

/** What `node --version` prints for the program at `path`, or undefined when it does not run. Asked once per path. */
export function nodeVersion(path: string): Promise<string | undefined> {
	const known = versions.get(path)
	if (known) return known
	const asked = askNodeVersion(path)
	versions.set(path, asked)
	return asked
}

function askNodeVersion(path: string): Promise<string | undefined> {
	return new Promise((resolve) => {
		try {
			const worker = new Worker(ASK_VERSION, { eval: true, workerData: path })
			worker.once('message', (output: unknown) =>
				resolve(typeof output === 'string' ? output : undefined),
			)
			worker.once('error', () => resolve(undefined))
			worker.once('exit', () => resolve(undefined))
		} catch {
			resolve(undefined)
		}
	})
}

export interface ToolchainInput {
	platform: NodeJS.Platform
	/** `<resources>/toolchain` exists; false for an unpacked app or a build without it. */
	layout: ToolchainLayout | undefined
	env: NodeJS.ProcessEnv
	/** The person asked for the app's own Node whatever the machine has. */
	alwaysBundledNode: boolean
	/** Test seam. */
	isFile?: (path: string) => boolean
	/** What `nodeVersion` said of the Node `nodeToAsk` names; without it that Node is not trusted. */
	versionOf?: (path: string) => string | undefined
}

export interface ToolchainPlan {
	node: 'system' | 'bundled'
	git: 'system' | 'bundled' | 'missing'
	/** Folders put before the machine's own PATH. */
	prepend: string[]
	/** Folders put after it. */
	append: string[]
}

/** The machine's Node whose version the plan turns on, or undefined when it does not turn on one. */
export function nodeToAsk(input: ToolchainInput): string | undefined {
	if (!input.layout || input.alwaysBundledNode || input.platform === 'darwin') return undefined
	const path = input.env[pathKey(input.env, input.platform)]
	return findOnPath(
		input.platform === 'win32' ? ['node.exe'] : ['node'],
		path,
		input.isFile ?? regularFile,
	)
}

/** Which tools the engine runs on, and where they go on its PATH. Reads the file system; changes nothing. */
export function planToolchain(input: ToolchainInput): ToolchainPlan {
	const win = input.platform === 'win32'
	const isFile = input.isFile ?? regularFile
	const path = input.env[pathKey(input.env, input.platform)]
	const plan: ToolchainPlan = { node: 'system', git: 'system', prepend: [], append: [] }
	if (!input.layout) {
		plan.git = findOnPath(win ? ['git.exe'] : ['git'], path, isFile) ? 'system' : 'missing'
		return plan
	}
	const systemNode = findOnPath(win ? ['node.exe'] : ['node'], path, isFile)
	// On a Mac the agent's commands run the Node the person's own terminal runs, whichever version.
	const usable =
		systemNode !== undefined &&
		(input.platform === 'darwin' || nodeIsNewEnough(input.versionOf?.(systemNode) ?? ''))
	if (input.alwaysBundledNode || !usable) {
		plan.node = 'bundled'
		plan.prepend.push(input.layout.bin)
	} else {
		// The machine's Node stays first; the shims only supply a tool it lacks (npm or npx).
		plan.append.push(input.layout.bin)
	}
	const git = findOnPath(win ? ['git.exe'] : ['git'], path, isFile)
	if (git && dirname(git) !== input.layout.gitGuard) plan.git = 'system'
	else if (win && isFile(join(input.layout.gitBin, 'git.exe'))) {
		plan.git = 'bundled'
		plan.append.push(input.layout.gitBin)
	} else plan.git = 'missing'
	return plan
}

/** The environment of a tool the engine starts: the plan's folders on PATH, and what the engine reads to match. */
export function applyToolchain(
	env: NodeJS.ProcessEnv,
	plan: ToolchainPlan,
	layout: ToolchainLayout | undefined,
	platform: NodeJS.Platform,
): NodeJS.ProcessEnv {
	if (!layout) return env
	const key = pathKey(env, platform)
	const current = (env[key] ?? '').split(delimiter).filter(Boolean)
	const path = [...plan.prepend, ...current, ...plan.append].join(delimiter)
	return {
		...env,
		[key]: path,
		NAMZU_TOOLCHAIN_DIR: layout.root,
		NAMZU_TOOLCHAIN_NODE: plan.node,
	}
}

export interface ToolchainHandle {
	/** The environment to start the engine, or a tool of it, with. Plans again at each call, so a changed setting applies at the next start. */
	env(base: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv>
	/** Asks now what `env` will need, so that an engine started soon after does not wait for it. */
	prepare(base: NodeJS.ProcessEnv): void
	/** The last plan, for diagnostics. */
	lastPlan(): ToolchainPlan | undefined
}

/** The toolchain of a running app. `layout` is undefined when the app carries none. */
export function createToolchain(options: {
	platform: NodeJS.Platform
	resourcesPath: string | undefined
	isPackaged: boolean
	alwaysBundledNode: () => boolean
	exists?: (path: string) => boolean
	plan?: (input: ToolchainInput) => ToolchainPlan
	isFile?: (path: string) => boolean
	nodeVersion?: (path: string) => Promise<string | undefined>
}): ToolchainHandle {
	const exists = options.exists ?? existsSync
	const layout =
		options.isPackaged && options.resourcesPath ? toolchainLayout(options.resourcesPath) : undefined
	const present = layout && exists(layout.bin) ? layout : undefined
	let last: ToolchainPlan | undefined
	const ask = options.nodeVersion ?? nodeVersion
	const inputFor = (env: NodeJS.ProcessEnv): ToolchainInput => ({
		platform: options.platform,
		layout: present,
		env,
		// Only asked when the app carries a toolchain: an unpacked app never reads the setting.
		alwaysBundledNode: present ? options.alwaysBundledNode() : false,
		...(options.isFile ? { isFile: options.isFile } : {}),
	})
	return {
		async env(base) {
			const input = inputFor(base)
			const node = nodeToAsk(input)
			const version = node === undefined ? undefined : await ask(node)
			const plan = (options.plan ?? planToolchain)({ ...input, versionOf: () => version })
			last = plan
			return applyToolchain(base, plan, present, options.platform)
		},
		prepare(base) {
			const node = nodeToAsk(inputFor(base))
			if (node !== undefined) void ask(node)
		},
		lastPlan: () => last,
	}
}

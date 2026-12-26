import type { SandboxEnvironment, SandboxExecAttribution } from '../types/sandbox/index.js'
import { SANDBOX_READ_ONLY_FOLDER_NAMES } from './read-only-folders.js'

/**
 * Reading a sandboxed command's failure: did the command fail, did the
 * sandbox refuse it, or did the launcher never get as far as running it?
 *
 * The model cannot tell these apart from an exit code. A denied write looks
 * like any other failure, so it retries the same command and burns turns
 * on something no retry can fix; a launcher that could not set up its
 * namespaces looks like the command crashing. Both call for a different
 * answer (ask for the escape, or report a runner fault).
 *
 * This is inference from stderr text, not a verdict from the kernel, and
 * the wording says so. It only ever adds a note; the result is unchanged.
 * One refusal is also looked for in stdout: a write to a folder the sandbox
 * keeps read-only. A shell command's two streams are usually merged there,
 * and the line has to name that folder, which other output rarely does.
 */

/** Launcher setup failures print this prefix before any user command runs. */
const RUNNER_PREFIX: Partial<Record<SandboxEnvironment, RegExp>> = {
	'linux-bwrap': /^bwrap: (?!execvp )/m,
	'linux-namespace': /^unshare: /m,
	'macos-seatbelt': /^sandbox-exec: /m,
}

const EROFS = /Read-only file system|\bEROFS\b/i
const PERMISSION = /Permission denied|Operation not permitted|\bEACCES\b|\bEPERM\b/i
/**
 * Lines a program prints when it could not reach the network. Standard libc,
 * curl, npm, pip and git wording; each names the lookup or the route, not a
 * server that answered with an error.
 */
const NETWORK_FAILURE = new RegExp(
	[
		'Could not resolve host',
		'Could not resolve hostname',
		'Temporary failure in name resolution',
		'Name or service not known',
		'Network is unreachable',
		'\\bENETUNREACH\\b',
		'\\bEAI_AGAIN\\b',
		'\\bENOTFOUND\\b',
		'getaddrinfo failed',
	].join('|'),
	'i',
)
const ABSOLUTE_PATH = /(?:^|[\s'"`:(])(\/[^\s'"`:)]+)/g

/** Only tiers that confine file writes can produce a sandbox denial. */
const CONFINES_FILES: ReadonlySet<SandboxEnvironment> = new Set(['linux-bwrap', 'macos-seatbelt'])

function within(path: string, root: string): boolean {
	return path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`)
}

function pathsIn(line: string): string[] {
	return [...line.matchAll(ABSOLUTE_PATH)].map((m) => m[1] as string)
}

export interface AttributionInput {
	readonly environment: SandboxEnvironment
	/** Read only for a write refused under `readOnlyPaths`. */
	readonly stdout?: string
	readonly exitCode: number
	readonly stderr: string
	readonly timedOut: boolean
	/** Paths the sandbox lets the command write: root, added directories, scratch. */
	readonly allowedRoots: readonly string[]
	/** Paths inside them that the sandbox keeps read-only; see `sandboxReadOnlyPaths`. */
	readonly readOnlyPaths?: readonly string[]
}

/**
 * Whether a refusal line names one of the read-only paths: by its full path, or
 * by its folder name at the start of a relative one (`.git/...`, `../.git`).
 * A nested folder of that name (`vendor/x/.git`) is not read-only and does not
 * match.
 */
function namesReadOnly(line: string, readOnlyPaths: readonly string[]): boolean {
	if (pathsIn(line).some((path) => readOnlyPaths.some((kept) => within(path, kept)))) return true
	// A path with a space in it is cut short above, so the kept paths are looked for as written.
	if (
		readOnlyPaths.some((kept) => {
			const at = line.indexOf(kept)
			return at !== -1 && /^(?:$|[/'"`:\s)])/.test(line.slice(at + kept.length))
		})
	)
		return true
	return SANDBOX_READ_ONLY_FOLDER_NAMES.some(
		(name) =>
			readOnlyPaths.some((path) => path.endsWith(`/${name}`)) &&
			new RegExp(
				`(?:^|[\\s'"\`(=])(?:\\.{1,2}/)*${name.replace('.', '\\.')}(?=$|[/'"\`:\\s)])`,
				'i',
			).test(line),
	)
}

export function attributeSandboxFailure(
	input: AttributionInput,
): SandboxExecAttribution | undefined {
	if (input.exitCode === 0 || input.timedOut) return undefined

	const runner = RUNNER_PREFIX[input.environment]
	if (runner?.test(input.stderr)) {
		const line = input.stderr.split('\n').find((l) => runner.test(l)) ?? ''
		return {
			kind: 'runner-failure',
			message: `The sandbox launcher failed before the command could run (${line.trim()}). This is a runner fault, not a failure of the command; retrying the same command will not help.`,
		}
	}

	if (!CONFINES_FILES.has(input.environment)) return undefined

	const lines = input.stderr.split('\n')
	const readOnlyPaths = input.readOnlyPaths ?? []
	if (
		readOnlyPaths.length > 0 &&
		[...lines, ...(input.stdout?.split('\n') ?? [])].some(
			(line) => (EROFS.test(line) || PERMISSION.test(line)) && namesReadOnly(line, readOnlyPaths),
		)
	) {
		return readOnlyDenial()
	}
	if (input.stderr === '') return undefined
	for (const line of lines) {
		if (EROFS.test(line)) return denial()
		if (!PERMISSION.test(line)) continue
		const paths = pathsIn(line)
		if (paths.some((p) => !input.allowedRoots.some((root) => within(p, root)))) return denial()
	}
	if (lines.some((line) => NETWORK_FAILURE.test(line))) return networkCut()
	return undefined
}

function networkCut(): SandboxExecAttribution {
	return {
		kind: 'network-cut',
		message:
			'This looks like the sandbox having no network: the command could not reach a host. This is inferred from the error text, not proven. Retrying the same command will fail the same way, and the code is not at fault; if the command needs the network, set dangerously_disable_sandbox: true on that one call (the user approves it each time), or tell the user it needs the network.',
	}
}

function readOnlyDenial(): SandboxExecAttribution {
	return {
		kind: 'denial',
		message:
			'This looks like the sandbox keeping a folder read-only: a program inside it can read but not write .git, .agents, .namzu or .aws at the top of the working folder or of an added folder, nor the git folder, hooks or configuration behind them. A git command that changes the repository usually needs one of these. This is inferred from the error text, not proven. Retrying the same command will fail the same way; if the write is needed, run that one command with dangerously_disable_sandbox: true (the user approves it each time), or tell the user what to run.',
	}
}

function denial(): SandboxExecAttribution {
	return {
		kind: 'denial',
		message:
			'This looks like a sandbox denial: the command touched a path the sandbox does not allow it to write. This is inferred from the error text, not proven. Retrying the same command will fail the same way; if the action is needed, ask to run it outside the sandbox instead.',
	}
}

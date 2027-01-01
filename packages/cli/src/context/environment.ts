/**
 * Where the agent is and when it is.
 *
 * The kernel already tells the model the working directory and the platform.
 * It does not tell it the DATE, and it does not tell it anything about the
 * repository. Both are missing facts a coding agent needs constantly and
 * cannot get right by guessing:
 *
 * - **The date.** A model with no clock answers from its training cut-off. It
 *   writes that date into a changelog entry, into the `last_updated` frontmatter
 *   this repository's own docs carry, into a copyright header — and reasons
 *   about "the current version" of everything from a year that has passed.
 *   Nothing about the output looks wrong; it is confidently, quietly stale.
 * - **The branch.** "Commit this" means something different on a release branch
 *   than on a scratch one, and an agent that has to spend a tool call to find
 *   out spends it on every session.
 *
 * ## What is deliberately NOT here
 *
 * **The working tree's dirty state.** It is the fact a reader will most want to
 * add, and adding it would cost real money for nothing. This block goes into
 * the system prompt, which is the CACHED prefix of every request; a file count
 * that changes whenever the agent saves a file would re-key that prefix on
 * essentially every turn. The date changes once a day and a branch changes
 * rarely, so those two are cheap to carry — and `git status` is one tool call
 * away for an agent that actually needs it, which is the right place to pay.
 *
 * In the interactive terminal the date and branch no longer ride in the
 * system prompt at all (`stable` below): they arrive as an environment reminder,
 * said once and again only when they change, so even that once-a-day re-key is
 * gone. The paragraph above explains why they were cheap enough to carry; the
 * reminder makes them free.
 *
 * Read fresh each turn for the same reason the branch is worth having at all: a
 * session that crosses midnight, or in which the agent checks out a branch
 * itself, must not keep asserting what was true when it started. Because the
 * text only changes when the fact changes, a fresh read costs a cache miss
 * exactly when a cache hit would have been wrong.
 */

import { execFile } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { type as osType, release } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { hostGitEnv, hostPowerShell, powershellToolOffering } from '@namzu/sdk'
import {
	type CommandShell,
	hostCommandShell,
	nodeDirectoryToAppend,
	presentPythonRuntime,
	startPythonRuntimeCheck,
	windowsShellFact,
} from '@namzu/sdk'

import type { PermissionMode } from '../permissions/mode.js'
import { toolOnOffer } from '../permissions/tool-flags.js'
import { namedZone } from './message-time.js'
import { configuredTimeZone, promptSettings } from './prompt-settings.js'

const run = promisify(execFile)

/** Bound on a single git call. A wedged repository must not stall a turn. */
const GIT_TIMEOUT_MS = 2_000

/**
 * Where the tools run and how the model gets past the edge of it.
 *
 * The model used to learn its boundary from refusal strings — "Path escapes
 * the working directory… Tools may only reach inside X" — and read every one
 * as a wall, including the ones with a door in them. Stated up front, it can
 * say what it can reach, and ask for the right thing when it cannot.
 */
export interface ExecutionBoundary {
	/** Present when commands run in the OS sandbox; absent means the host. */
	readonly sandbox?: {
		/** The environment the sandbox resolved to, e.g. `linux-bwrap`. */
		readonly environment: string
		/** Controls this machine actually applies, e.g. `filesystem`, `network`. */
		readonly enforced: readonly string[]
	}
	/**
	 * What a sandboxed command's `dangerously_disable_sandbox` gets: put to the
	 * user (`ask`), granted unasked by configuration (`unattended`), or refused
	 * (`refused` — escapes off, or nobody to ask). Ignored on the host.
	 */
	readonly escape: 'ask' | 'unattended' | 'refused'
	/** Whether a person answers the permission prompts in this session. */
	readonly interactive: boolean
	/**
	 * The permission mode the turn starts under. Absent leaves the sentence
	 * about permissions general, as it was before the mode was passed.
	 */
	readonly mode?: PermissionMode
	/**
	 * This prompt is a sub-agent's. It has no operator of its own and is told
	 * nothing about the mode: its calls follow the session that started it.
	 */
	readonly delegated?: boolean
	/**
	 * `permissions.outsideRoot: refuse`: a path outside the working directory
	 * and the added directories is refused without asking, in every mode.
	 */
	readonly outsideRoot?: 'refuse'
}

/** What the model needs to know about running under WSL. */
export interface WslFacts {
	/** `WSL_DISTRO_NAME`, when the environment carries it. */
	readonly distro: string | null
	/** Windows executables can be started from the Linux side. */
	readonly interop: boolean
	/** Windows drives mounted under the mount root, as `/mnt/<letter>` by default. */
	readonly drives: readonly string[]
	/**
	 * Where the drives are mounted, with a trailing slash: `[automount] root`
	 * in `/etc/wsl.conf`. Absent means `/mnt/`.
	 */
	readonly mountRoot?: string
}

/**
 * WSL, or `undefined` on any other Linux.
 *
 * The environment is the signal: WSL sets `WSL_DISTRO_NAME` in every
 * process it starts, and `WSL_INTEROP` names the interop socket when interop
 * is on. Interop also counts as on when its binfmt handler is registered
 * (`/proc/sys/fs/binfmt_misc/WSLInterop`), which survives a shell that
 * dropped the variable. Drives are the one-letter directories under the
 * mount root (`/mnt/` unless `/etc/wsl.conf` moves it) — `/mnt/wsl` and
 * `/mnt/wslg` are WSL's own and are not drives.
 *
 * Every probe is injectable so a test can describe a machine it is not
 * running on; the defaults read this one.
 */
export function detectWsl(
	env: NodeJS.ProcessEnv = process.env,
	probe: {
		readonly exists?: (path: string) => boolean
		readonly list?: (path: string) => readonly string[]
		/** The mount root; absent reads `/etc/wsl.conf`. */
		readonly mountRoot?: string
	} = {},
): WslFacts | undefined {
	const distro = env.WSL_DISTRO_NAME?.trim() || null
	const socket = env.WSL_INTEROP?.trim() || null
	if (!distro && !socket) return undefined
	const exists = probe.exists ?? existsSync
	const list =
		probe.list ??
		((path: string) => {
			try {
				return readdirSync(path)
			} catch {
				return []
			}
		})
	const interop = socket !== null || exists('/proc/sys/fs/binfmt_misc/WSLInterop')
	const mountRoot = probe.mountRoot ?? readWslMountRoot()
	const drives = list(mountRoot === '/' ? '/' : mountRoot.slice(0, -1))
		.filter((name) => /^[a-z]$/i.test(name))
		.sort()
		.map((name) => `${mountRoot}${name}`)
	return { distro, interop, drives, mountRoot }
}

/** Where WSL mounts the Windows drives unless `/etc/wsl.conf` moves them. */
export const DEFAULT_WSL_MOUNT_ROOT = '/mnt/'

/**
 * The `[automount] root` of a `wsl.conf`, with a trailing slash; `/mnt/` when
 * the file, the section or the key is absent, or the value is not absolute.
 *
 * The same reading `@namzu/browser` makes (`parseWslMountRoot` there), kept
 * here because the CLI's leaf packages do not import one another: sections
 * and keys in any case, `#`/`;` comments, quotes around the value, a BOM.
 */
export function parseWslMountRoot(wslConf: string | undefined): string {
	if (!wslConf) return DEFAULT_WSL_MOUNT_ROOT
	let inAutomount = false
	let root: string | undefined
	for (const raw of wslConf.replace(/^\uFEFF/, '').split(/\r?\n/)) {
		const line = raw.trim()
		if (line.length === 0 || line.startsWith('#') || line.startsWith(';')) continue
		const section = /^\[([^\]]+)\]$/.exec(line)
		if (section) {
			inAutomount = (section[1] ?? '').trim().toLowerCase() === 'automount'
			continue
		}
		const eq = line.indexOf('=')
		if (!inAutomount || eq <= 0 || line.slice(0, eq).trim().toLowerCase() !== 'root') continue
		let value = line
			.slice(eq + 1)
			.replace(/\s[#;].*$/, '')
			.trim()
		if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1)
		root = value
	}
	if (!root || !root.startsWith('/')) return DEFAULT_WSL_MOUNT_ROOT
	return root.endsWith('/') ? root : `${root}/`
}

/** This machine's mount root, from `/etc/wsl.conf`; `/mnt/` when it cannot be read. */
export function readWslMountRoot(
	readFile: (path: string) => string | undefined = (path) => {
		try {
			return readFileSync(path, 'utf8')
		} catch {
			return undefined
		}
	},
): string {
	return parseWslMountRoot(readFile('/etc/wsl.conf'))
}

/** Windows' `System32` as WSL mounts it: `/mnt/c/Windows/System32` under the default root. */
export function wslSystem32(mountRoot: string = DEFAULT_WSL_MOUNT_ROOT): string {
	return `${mountRoot}c/Windows/System32`
}

export interface EnvironmentFacts {
	/** ISO calendar date, `YYYY-MM-DD`, in the machine's own timezone. */
	readonly today: string
	/** Session tool roster, including deferred tools. Omit for the default guidance. */
	readonly tools?: readonly string[] | undefined
	/** Directories besides the working directory the file tools may reach, absolute. */
	readonly additionalDirectories?: readonly string[]
	/**
	 * The session's own scratch folder, absolute. The file tools may write there
	 * without asking. Left unstated when the tools run in a sandbox, which does not
	 * have it. The path is session-specific, so it is said with the date and branch
	 * (a reminder, or the dynamic block), never in the cached prefix; the prefix only
	 * says, without the path, that the folder exists.
	 */
	readonly scratchpadDirectory?: string
	/** Where the tools run; absent leaves the boundary unstated, as before. */
	readonly boundary?: ExecutionBoundary
	/** Present when this is WSL. */
	readonly wsl?: WslFacts
	/** The application the session runs in, when it is the desktop one: it shows files in its Browser and Files panes. */
	readonly host?: 'desktop'
	/** A desktop chat that belongs to no project. */
	readonly desktopChat?: boolean
	/** The working directory is a chat's temporary folder made by the desktop application (it carries its marker). */
	readonly temporaryFolder?: boolean
	/**
	 * `branch` when on one, `null` when the working directory is not a
	 * repository, `'detached'` when it is one with no branch checked out.
	 */
	readonly branch: string | null
	readonly isRepository: boolean
	/** Known only when both git administration directories could be read. */
	readonly linkedWorktree?: boolean
	/** `includeGitInstructions` is off: the repository facts are left out of what the model is told. */
	readonly gitOmitted?: boolean
	/** `language`: the language replies are written in. */
	readonly language?: string
	/** Host OS name and release, not a guessed distribution or sandbox guest. */
	readonly osVersion?: string
	/** The resolver used by host command execution, never the login `$SHELL`. */
	readonly executionShell?: CommandShell
	/** Set on a Windows host that offers the `powershell` tool: the edition it runs. */
	readonly powershell?: '5.1' | '7'
	/**
	 * Set when the user's PATH has no `node`: the directory of the runtime's own
	 * binary, which shell commands get at the end of their PATH.
	 */
	readonly nodeDirectory?: string
	/** The document runtime (Python and its libraries) is installed and its folder is present. */
	readonly documentRuntime?: boolean
	/**
	 * This surface offers computer use as a switch the person controls. Said whether the switch is
	 * on or off, so turning it on never rewrites the cached prompt prefix.
	 */
	readonly computerUseOffer?: boolean
	/**
	 * What this session can do with skills: `save` is true when the `save_skill` tool is among its
	 * tools (the interactive terminal and the desktop app), false for a run nobody confirms in.
	 */
	readonly skills?: { readonly save: boolean }
	/** True for a run that is one turn and closes: no `monitor` tool is offered, so nothing can wake it later. */
	readonly monitorOff?: boolean
	/** True for a run that is one turn and waits for its monitors before it exits (`exec`): a background command's exit starts no new turn. */
	readonly singleShot?: boolean
	/** The run stays open after its last turn for a background command (`exec`); absent, nothing waits for one. */
	readonly waitedAtEnd?: boolean
	/** The switch is on but the desktop did not start: why, in one line. */
	readonly computerUseFailure?: string
}

/**
 * The machine's local calendar date.
 *
 * Local, not UTC: the user's "today" is the one on their wall, and an agent
 * that writes tomorrow's date into a changelog because the machine is eight
 * hours behind UTC has made exactly the mistake this exists to prevent.
 */
export function localIsoDate(now: Date, zoneName?: string): string {
	const pad = (n: number): string => String(n).padStart(2, '0')
	// The person's chosen zone (`timeZone`): the calendar date on that wall.
	const zone = zoneName ? namedZone(now, zoneName) : undefined
	if (zone) {
		const local = new Date(now.getTime() + zone.offsetMinutes * 60_000)
		return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`
	}
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

async function git(cwd: string, args: readonly string[]): Promise<string | null> {
	try {
		const { stdout } = await run('git', [...args], {
			cwd,
			timeout: GIT_TIMEOUT_MS,
			env: hostGitEnv(),
		})
		const out = stdout.trim()
		return out.length > 0 ? out : null
	} catch {
		// No git on the machine, not a repository, or the call timed out. All
		// three mean the same thing to a caller: this fact is unavailable, and
		// the block below simply does not claim it.
		return null
	}
}

/** Injectable observations keep environment tests independent of the test host. */
export interface EnvironmentProbe {
	readonly git?: (cwd: string, args: readonly string[]) => Promise<string | null>
	readonly osVersion?: () => string
	readonly executionShell?: () => CommandShell
	/** The PowerShell edition the tool runs where it is offered on a Windows host; absent elsewhere. */
	readonly powershell?: () => '5.1' | '7' | undefined
	readonly nodeDirectory?: () => string | undefined
	/** Whether Python is present (a file check, nothing is started). */
	readonly documentRuntime?: () => boolean
	readonly temporaryFolder?: (cwd: string) => boolean
}

/** The file the desktop application puts in the temporary folder it makes for a chat. */
export const TEMPORARY_FOLDER_MARKER = '.desktop-scratch.json'

function hasTemporaryFolderMarker(cwd: string): boolean {
	try {
		const entry = lstatSync(join(cwd, TEMPORARY_FOLDER_MARKER))
		return entry.isFile() && !entry.isSymbolicLink()
	} catch {
		return false
	}
}

export async function readEnvironmentFacts(
	cwd: string,
	now: Date = new Date(),
	probe: EnvironmentProbe = {},
): Promise<EnvironmentFacts> {
	const readGit = probe.git ?? git
	// `symbolic-ref` rather than `rev-parse --abbrev-ref HEAD`, because it
	// answers on an unborn branch — a freshly initialised repository with no
	// commit yet, where `rev-parse HEAD` fails and would be read as "not a
	// repository". All probes run at once: they are independent and each is a
	// process.
	const [insideWorkTree, branch, gitDir, commonDir] = await Promise.all([
		readGit(cwd, ['rev-parse', '--is-inside-work-tree']),
		readGit(cwd, ['symbolic-ref', '--short', 'HEAD']),
		readGit(cwd, ['rev-parse', '--absolute-git-dir']),
		readGit(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
	])
	const isRepository = insideWorkTree === 'true'
	return {
		today: localIsoDate(now, configuredTimeZone()),
		...(promptSettings().includeGitInstructions === false ? { gitOmitted: true } : {}),
		...(promptSettings().language ? { language: promptSettings().language } : {}),
		// A repository with no symbolic HEAD is on a detached one. Distinguishing
		// that from "not a repository" matters: on a detached HEAD a commit goes
		// nowhere reachable, and an agent about to commit should know.
		branch: isRepository ? (branch ?? 'detached') : null,
		isRepository,
		...(isRepository && gitDir && commonDir
			? { linkedWorktree: resolve(cwd, gitDir) !== resolve(cwd, commonDir) }
			: {}),
		osVersion: (probe.osVersion ?? (() => `${osType()} ${release()}`))(),
		executionShell: (probe.executionShell ?? hostCommandShell)(),
		...powershellFact((probe.powershell ?? hostPowerShellEdition)()),
		...nodeDirectoryFact((probe.nodeDirectory ?? ownNodeDirectory)()),
		...((probe.documentRuntime ?? documentRuntimeIsPresent)() ? { documentRuntime: true } : {}),
		...((probe.temporaryFolder ?? hasTemporaryFolderMarker)(cwd) ? { temporaryFolder: true } : {}),
	}
}

function hostPowerShellEdition(): '5.1' | '7' | undefined {
	if (process.platform !== 'win32' || !powershellToolOffering({}).offered) return undefined
	return hostPowerShell()?.powershellEdition
}

function powershellFact(edition: '5.1' | '7' | undefined): { powershell?: '5.1' | '7' } {
	return edition === undefined ? {} : { powershell: edition }
}

/**
 * The Python that comes with Namzu counts as there whenever its folder is present and valid: a
 * file check, no process is started. The lookup runs in the background and never holds a turn.
 */
function documentRuntimeIsPresent(): boolean {
	void startPythonRuntimeCheck()
	return presentPythonRuntime() !== undefined
}

function ownNodeDirectory(): string | undefined {
	const path = process.env.PATH
	return path === undefined ? undefined : nodeDirectoryToAppend(path)
}

function nodeDirectoryFact(dir: string | undefined): { nodeDirectory?: string } {
	return dir === undefined ? {} : { nodeDirectory: dir }
}

/** How {@link composeEnvironmentPrompt} is read. */
export interface EnvironmentPromptOptions {
	/**
	 * Leave out what changes while a session runs: date, branch, worktree and
	 * the permission mode's wording. The text then belongs in the cached
	 * prefix, because nothing in it is re-keyed by a new day, a checkout or a
	 * mode switch. Those facts ride in reminders instead (see
	 * `reminders/environment.ts` and `reminders/mode.ts`).
	 */
	readonly stable?: boolean
	/**
	 * Leave out what the person can change while a session runs (added folders,
	 * reply language, why computer use could not start): reminders say those (see
	 * `reminders/settings.ts`).
	 */
	readonly settingsInReminders?: boolean
}

/** The added folders, in the words the model acts on. */
export function additionalDirectoriesFact(
	directories: readonly string[],
	filesOffered: boolean,
): string {
	return `Besides the working directory, ${filesOffered ? 'the file tools' : 'shell commands'} may reach these directories, by absolute path: ${directories.map((d) => `\`${d}\``).join(', ')}. Relative paths resolve against the shell's current directory, which is the working directory; do not \`cd\` to reach them.`
}

export function replyLanguageFact(language: string): string {
	return `Write your replies, explanations and questions to the person in ${language}. Code, commands, file names and quoted tool output stay as they are.`
}

export function computerUseFailureFact(failure: string, desktop: boolean): string {
	return `Computer use is switched on, so it is not off, but it could not start: ${failure} Tell the person that, not that it is off; it is tried again after they turn it off and on in ${desktop ? 'Settings, Tools' : '/config'}.`
}

const FILE_WRITERS = ['edit', 'write']
export const FILE_TOOLS: readonly string[] = ['read', 'grep', 'glob', ...FILE_WRITERS]

function hasFileWriter(tools: EnvironmentFacts['tools']): boolean {
	return FILE_WRITERS.some((name) => toolOnOffer(tools, name))
}

export type EnvironmentReminderFacts = Pick<
	EnvironmentFacts,
	| 'today'
	| 'branch'
	| 'isRepository'
	| 'linkedWorktree'
	| 'scratchpadDirectory'
	| 'gitOmitted'
	| 'tools'
>

/** Date, repository and scratch facts that can change under a running session. */
export function environmentFactLines(facts: EnvironmentReminderFacts): string[] {
	const lines = [`Today's date is ${facts.today}.`]
	if (facts.gitOmitted) {
		// The person turned the repository facts off: say nothing about branches or worktrees.
	} else if (!facts.isRepository) {
		lines.push('The working directory is not a git repository.')
	} else if (facts.branch === 'detached') {
		lines.push(
			'The working directory is a git repository with a detached HEAD — no branch is checked out, so a commit made here is not reachable from any branch.',
		)
	} else {
		lines.push(`The working directory is a git repository on branch \`${facts.branch}\`.`)
	}
	if (!facts.gitOmitted && facts.isRepository && facts.linkedWorktree) {
		lines.push(
			'This is a linked git worktree: it has its own working files and HEAD, but shares repository history with other worktrees. Run every command and edit from this directory, not the main checkout. The stash is shared across worktrees: use a WIP commit or `git stash push -u -m <tag>`.',
		)
	}
	const shell = toolOnOffer(facts.tools, 'bash')
	if (facts.scratchpadDirectory && (shell || hasFileWriter(facts.tools))) {
		lines.push(
			`The session's scratch folder is \`${facts.scratchpadDirectory}\`.${
				shell
					? ' In shell commands, `$NAMZU_SCRATCH` is a short path to the same folder; use it rather than typing the long one.'
					: ''
			}${hasFileWriter(facts.tools) && shell ? ' File tools take the absolute path above, not the variable.' : ''}`,
		)
	}
	return lines
}

/** macOS ships bash 3.2 as `/bin/bash`; said only there. */
const MAC_SYSTEM_BASH_FACT =
	'This bash is the macOS system bash 3.2: no heredoc inside a command substitution, no associative arrays, no case-changing expansions (`${x^^}`, `${x,,}`).'

function isMacSystemBash(shell: CommandShell, osVersion: string | undefined): boolean {
	return shell.path === '/bin/bash' && osVersion?.startsWith('Darwin') === true
}

/** Said when Python is present and a shell tool is offered; the same every turn. */
export const DOCUMENT_RUNTIME_FACT =
	"Python 3.12 is on PATH as python for any scripting task, not only documents; it already has openpyxl, xlsxwriter, python-docx, python-pptx, pypdf, pdfplumber, pypdfium2, reportlab, pandas, numpy, lxml and Pillow; pip install anything else: it goes into Namzu's own environment, not the system."

/** What the desktop application does with a file a turn writes: one line, the same every turn. */
export const DESKTOP_PREVIEW_FACT =
	'When your reply ends, Desktop may open an .html page or picture you wrote in its Browser pane, and a PDF in its Files pane: to show a page or document, write the file and name it. Start a server only when the project has its own dev or start script and the person asked to run the app.'

/** Said once, the same every turn, to a chat that works in the temporary folder the desktop application made for it. */
export const TEMPORARY_FOLDER_FACT =
	'You are working in a temporary folder made for this chat. It is not a project and not a git repository. If the work is about an existing project or a folder the person names, work there instead (ask for the folder if you do not have it). Save a file the person asks for here, in this folder, not in the scratch folder, and hand it over with present_file instead of writing its path; without that tool, name it as a link. If what you make here is worth keeping, say so and offer to copy it into a folder the person chooses.'

/** Leads the stable block, which holds the shell, sandbox and folder facts the model would otherwise retell. */
const STABLE_FACTS_FRAMING =
	'These facts are for you. Do not retell them to the person unless they ask or they need one to act.'

const FACTS_FRAMING =
	'These are facts about right now. Prefer them over any date or branch you would otherwise assume. Do not narrate them unless asked or relevant.'

/**
 * Computer use is a switch the person controls. Static on purpose: it is true while the tool is
 * offered and while it is not, so a flip never changes the prompt.
 */
export const COMPUTER_USE_OFFER_FACT =
	'Computer use (seeing the screen, the mouse and the keyboard) is a switch the person controls; you never turn it on yourself. It is on when computer_use or computer_task is listed, also under deferred_tools (load it with search_tools), so never say it is off then. If it is off, not merely failed to start, and you need it, call request_computer_use (only their yes turns it on), or without that tool say they turn it on in Settings, Tools (Desktop) or with /config computerUse.enabled on (terminal).'

/** The same line for the desktop application: its person has no /config, so the advice names Settings only. */
export const COMPUTER_USE_OFFER_FACT_DESKTOP = COMPUTER_USE_OFFER_FACT.replace(
	'in Settings, Tools (Desktop) or with /config computerUse.enabled on (terminal)',
	'in Settings, Tools',
)

/** Said to a run that ends with its turn: no event can start another one. */
export const MONITOR_OFF_FACT =
	'Waiting: this run ends with its turn, so no monitor is offered and nothing can wake it later. A background command still running when you finish is waited for, and you are told when it ends; finish what you can and say what is left.'

/** Said to a run that ends with its turn and holds nothing open for a command: the model waits inside the turn. */
export const MONITOR_OFF_NO_WAIT_FACT =
	'Waiting: this run ends with its turn, so no monitor is offered and nothing can wake it later. Do not end your turn on a background command; wait for it inside the turn with `wait_for_job`, or finish what you can and say what is left.'

/** Said to a one-turn run that still offers `monitor`: only a monitor event is waited for. */
export const SINGLE_SHOT_WAIT_FACT =
	'Waiting: this run ends with its turn. A background command still running when you finish is waited for, and you are told when it ends; a `monitor` you started is waited for before the run ends.'

/** What a session knows about creating skills, so a question about it is answered without a search. */
export function skillFactLines(save: boolean): string[] {
	if (!save)
		return [
			'Skills: saving a skill is not available in this place (no save_skill tool). A question about creating skills is answered directly, without exploring the file system; show a draft if asked and say plainly that saving is not available in this place. Never tell the person to open a terminal.',
		]
	return [
		'Skills: a skill is a folder with one SKILL.md (a name, a description, instructions) that later conversations load. Create or improve one with the skill-creator skill (interview, show the draft, then save with the save_skill tool: the person sees the whole file, picks where it goes or cancels, and it is usable from their next message). Never write a SKILL.md into a skills folder by hand. A question about creating skills is answered directly, without exploring the file system. Do not tell the person to open a terminal.',
	]
}

export function composeEnvironmentPrompt(
	facts: EnvironmentFacts,
	options: EnvironmentPromptOptions = {},
): string {
	const stable = options.stable === true
	const shellOffered = toolOnOffer(facts.tools, 'bash')
	const filesOffered = FILE_TOOLS.some((name) => toolOnOffer(facts.tools, name))
	const fileWriter = hasFileWriter(facts.tools)
	// The framing line leads the block, so the facts below are read as facts.
	const lines = stable ? [] : [FACTS_FRAMING, ...environmentFactLines(facts)]
	const settingsHere = options.settingsInReminders !== true
	if (settingsHere && (filesOffered || shellOffered) && facts.additionalDirectories?.length) {
		lines.push(additionalDirectoriesFact(facts.additionalDirectories, filesOffered))
	}
	if (facts.scratchpadDirectory && !facts.boundary?.sandbox && (shellOffered || fileWriter)) {
		lines.push(
			// No path here: it differs for every session, and this block is in the cached prefix. The path is one of the environment facts.
			`This session has a private scratch folder, named in the environment facts${shellOffered ? ' and available to shell commands as `$NAMZU_SCRATCH`' : ''}${fileWriter ? ', which the file tools can write to without asking' : ''}. Keep temporary files there rather than in the shared temporary folder.`,
		)
	}
	if (settingsHere && facts.language) lines.push(replyLanguageFact(facts.language))
	if (facts.osVersion && facts.tools?.length !== 0)
		lines.push(`Host OS version: ${facts.osVersion}.`)
	if (shellOffered && facts.executionShell) {
		const shell = facts.executionShell
		lines.push(
			`Host execution shell: ${shell.path ? `\`${shell.path}\`` : 'the platform command shell'} (${shell.dialect} dialect).`,
		)
		const windowsFact = facts.boundary?.sandbox ? undefined : windowsShellFact(shell)
		if (windowsFact !== undefined) lines.push(windowsFact)
		if (!facts.boundary?.sandbox && isMacSystemBash(shell, facts.osVersion)) {
			lines.push(MAC_SYSTEM_BASH_FACT)
		}
		if (facts.boundary?.sandbox) {
			lines.push(
				'Inside the sandbox, commands use bash if the guest has it, otherwise /bin/sh; the host shell above applies only to host execution.',
			)
		}
	}
	if (facts.powershell && toolOnOffer(facts.tools, 'powershell') && !facts.boundary?.sandbox) {
		lines.push(
			`Shells here: \`bash\` and \`powershell\` (${facts.powershell === '7' ? 'PowerShell 7' : 'Windows PowerShell 5.1'}). Use \`powershell\` for cmdlets and .ps1 scripts; in it the scratch folder is \`$env:NAMZU_SCRATCH\`.`,
		)
	}
	if (shellOffered && facts.nodeDirectory) {
		lines.push(
			`No \`node\` is on the user's PATH. Shell commands still find the runtime's own \`node\` because its directory, \`${facts.nodeDirectory}\`, is added at the end of their PATH; so are the tools beside it. Use that one rather than searching the machine for another.`,
		)
	}
	if (shellOffered && facts.documentRuntime && !facts.boundary?.sandbox)
		lines.push(DOCUMENT_RUNTIME_FACT)
	if (facts.boundary && (shellOffered || filesOffered))
		lines.push(
			...boundaryLines(
				facts.boundary,
				stable,
				shellOffered,
				filesOffered,
				facts.host,
				facts.desktopChat === true,
			),
		)
	if (facts.wsl && shellOffered)
		lines.push(
			...wslLines(facts.wsl, facts.boundary, filesOffered, facts.host, facts.desktopChat === true),
		)
	if (facts.host === 'desktop' && (shellOffered || fileWriter)) lines.push(DESKTOP_PREVIEW_FACT)
	if (facts.temporaryFolder) lines.push(TEMPORARY_FOLDER_FACT)
	if (facts.skills && facts.tools?.length !== 0) lines.push(...skillFactLines(facts.skills.save))
	if (toolOnOffer(facts.tools, 'wait_for_job')) {
		if (facts.monitorOff)
			lines.push(facts.waitedAtEnd === true ? MONITOR_OFF_FACT : MONITOR_OFF_NO_WAIT_FACT)
		else if (facts.singleShot) lines.push(SINGLE_SHOT_WAIT_FACT)
	}
	const computerUseOffer = facts.computerUseOffer && facts.tools?.length !== 0
	const desktopHost = facts.host === 'desktop'
	if (computerUseOffer)
		lines.push(desktopHost ? COMPUTER_USE_OFFER_FACT_DESKTOP : COMPUTER_USE_OFFER_FACT)
	if (settingsHere && computerUseOffer && facts.computerUseFailure)
		lines.push(computerUseFailureFact(facts.computerUseFailure, desktopHost))
	if (stable && lines.length > 0) lines.unshift(STABLE_FACTS_FRAMING)
	return `## Environment\n\n${lines.join('\n')}`
}

/**
 * What the permission mode does to a call on the host, said per mode and never
 * more than the mode does: the safety rules that no mode relaxes are named as
 * such, so a mode that stops asking is not read as one that stops checking.
 */
export function permissionSentence(boundary: ExecutionBoundary, stable = false): string {
	if (stable) {
		return 'Shell commands and file changes go through the permission settings. Whether the user is asked first depends on the permission mode; you are told whenever the mode is anything but the usual one, and when it ends (plan mode has its own notices).'
	}
	if (boundary.delegated) {
		return 'Your shell commands and file changes follow the permission mode of the session that started you. You have no one to ask yourself, and a refused call stays refused.'
	}
	const noOneAsks = boundary.interactive
		? ''
		: ' Nobody is at the terminal, so a call that would ask is refused.'
	switch (boundary.mode) {
		case undefined:
			return 'Shell commands and file changes go through the permission settings, which may ask the user before they run.'
		case 'prompt':
			return `Shell commands and file changes the user's rules do not already allow are put to the user before they run.${noOneAsks}`
		case 'accept-edits':
			return `File edits and simple file commands in the working directory run without asking; any other shell command or change is put to the user first.${noOneAsks}`
		case 'plan':
			return 'This is plan mode: reading is allowed and every change is refused, except to the plan file, until the user leaves plan mode.'
		case 'bypass':
			return "Permission prompts are off in this mode, so calls run without asking. What always needs the user still does: removing a home or top-level directory, a computer or browser step that sends, deletes or pays, and what the user's rules say to ask about. The safety rules apply as usual."
		case 'classify':
			// Also the stance: the automatic check decides, so a question to the user changes nothing.
			return `Calls that would otherwise ask the user are checked automatically instead, and some may still be refused. A refused call is a decision, not an error to route around, so do not ask the user to approve it; take a safer route or explain what was blocked.${noOneAsks}`
		case 'strict':
			// Also the stance: nobody is asked, so a refused call is not retried.
			return 'Only preapproved tools run; any other call is refused without asking anyone, so pick a preapproved tool for each step, and say what you could not do instead of retrying a refused call.'
		case 'auto':
			// Also the stance: nobody is asked, so a refusal is answered with another route, not a request.
			return 'Nobody is asked: routine calls run and anything out of bounds is refused, and the right response to a refusal is another route or a report of what was blocked, not a request for approval.'
	}
}

/**
 * How the person gives the session another directory. The desktop application
 * has its own place for that, and no command line to type it in; a chat without
 * a project has no such page.
 */
const DESKTOP_GIVE_ACCESS = "give the project access to it on the project's Environment page"
const DESKTOP_CHAT_GIVE_ACCESS = 'attach the files to this chat or open that folder as a project'

/** The boundary, and the way past it, in the words the model acts on. */
function boundaryLines(
	boundary: ExecutionBoundary,
	stable: boolean,
	shellOffered: boolean,
	filesOffered: boolean,
	host: EnvironmentFacts['host'],
	desktopChat: boolean,
): string[] {
	const desktop = host === 'desktop'
	const giveAccess = desktopChat ? DESKTOP_CHAT_GIVE_ACCESS : DESKTOP_GIVE_ACCESS
	if (!boundary.sandbox) {
		const outside =
			boundary.outsideRoot === 'refuse'
				? `A path anywhere else is refused without asking, in every mode, because the setting permissions.outsideRoot is refuse. If you need one, say which directory and why, so the user can ${desktop ? giveAccess : 'add it (`--add-dir <path>` or `/add dir <path>`)'} or change the setting.`
				: boundary.delegated
					? 'A path anywhere else is refused, or decided by the session that started you, and you cannot approve it yourself. If you needed a directory, name it in your summary.'
					: boundary.interactive
						? `A path anywhere else is not refused outright: the user is asked to approve that call first, every time — in plan mode too, for a read; the strict permission mode refuses it. When you need a directory repeatedly, suggest the user ${desktop ? giveAccess : 'add it with `/add dir <path>`'}.`
						: `A path anywhere else is refused in this session, because it needs a person to approve it and nobody is ${desktop ? `here to answer. If you need one, say which directory and why, so the user can ${giveAccess} and run it again.` : 'at the terminal. If you need one, say which directory and why, so the user can add it (`--add-dir <path>`) and run again.'}`
		return [
			`Tools run on this machine, not in a sandbox. ${shellOffered ? permissionSentence(boundary, stable) : 'File tool calls go through the permission settings.'}`,
			`${filesOffered ? 'The file tools reach' : 'Shell commands can reach'} the working directory and any added directories directly. ${outside} A refusal that remains is a decision, not a missing file; say so rather than retrying another spelling.`,
		]
	}
	if (!shellOffered) {
		return [
			'The file tools reach only the working directory and the added directories.',
			directoryAccessLine(boundary, desktop, giveAccess),
		]
	}
	const { environment, enforced } = boundary.sandbox
	const network = enforced.includes('network')
		? ' The network is cut inside it.'
		: ' It does not cut the network on this machine.'
	const escapeRoute =
		boundary.escape === 'ask'
			? 'When one command genuinely cannot work inside it (it needs the network, a path it does not mount, or a host tool), set `dangerously_disable_sandbox: true` on that one `bash` call: the user is asked to approve it every time, whatever else is approved, except in bypass mode; the plan and strict permission modes refuse it. Never use it to get around a permission refusal.'
			: boundary.escape === 'unattended'
				? 'When one command genuinely cannot work inside it, `dangerously_disable_sandbox: true` on that `bash` call runs it on the host: this session is configured to allow that without asking, and every use is recorded. Use it only when the sandbox is the obstacle.'
				: 'Commands cannot leave the sandbox in this session. When one needs something the sandbox withholds, say what and why, and let the user decide.'
	// Said per what the platform enforces, never more. A tier that does not
	// confine the file system (`linux-namespace`, `basic`) leaves the whole
	// host visible to a command; one that does still shows it the system
	// directories programs need, read-only, and a private /tmp.
	const files = enforced.includes('filesystem')
		? ' Inside it, commands can read and write the working directory and the added directories; the system directories programs need are readable, /tmp is private to the command, and the rest of this machine (the home directory, other projects, other mounts) cannot be reached from it, so no spelling of such a path will be found.'
		: ' It does not confine the file system here, so commands can still see files outside the working directory.'
	return [
		`Shell commands run in a sandbox (${environment}${enforced.length > 0 ? `, enforcing ${enforced.join(', ')}` : ', enforcing nothing on this platform'}).${files}${network}${filesOffered ? ' The file tools reach only the working directory and the added directories.' : ''}`,
		`${directoryAccessLine(boundary, desktop, giveAccess)} ${escapeRoute}`,
	]
}

function directoryAccessLine(
	boundary: ExecutionBoundary,
	desktop: boolean,
	giveAccess: string,
): string {
	if (boundary.delegated)
		return 'To reach another directory, name it in your summary; the session that started you decides whether to add it.'
	return `To reach another directory, ask the user to ${desktop ? `${giveAccess}.` : 'add it with `/add dir <path>` (the next turn binds it).'}`
}

/** WSL: where the Windows side is, and how to reach it from here. */
function wslLines(
	wsl: WslFacts,
	boundary: ExecutionBoundary | undefined,
	filesOffered: boolean,
	host: EnvironmentFacts['host'],
	desktopChat: boolean,
): string[] {
	const desktop = host === 'desktop'
	// Only a sandbox that confines the file system hides the drives; one that
	// does not leaves them visible to commands, like the host.
	const sandboxed = boundary?.sandbox?.enforced.includes('filesystem') === true
	const fileTools =
		boundary?.sandbox !== undefined
			? `the file tools reach them only once ${desktop ? (desktopChat ? 'the user has attached them or opened their folder as a project' : 'the user has given the project access to them') : 'added with `/add dir`'}`
			: boundary?.outsideRoot === 'refuse'
				? 'a file tool reaching them is refused, because the setting permissions.outsideRoot is refuse'
				: boundary?.interactive === false
					? 'a file tool reaching them is refused in this session, since nobody is here to approve it'
					: 'a file tool reaching them asks for approval first, like any other outside path'
	// The paths below are ones the model will type, so they follow the mount
	// root; under the default one the text is what it always was.
	const root = wsl.mountRoot ?? DEFAULT_WSL_MOUNT_ROOT
	const drives =
		wsl.drives.length > 0
			? `Windows drives are mounted under ${wsl.drives.map((d) => `\`${d}\``).join(', ')} (\`C:\\Users\` is \`${root}c/Users\`; \`wslpath -w\` and \`wslpath -u\` convert).`
			: `No Windows drive is mounted under \`${root === '/' ? '/' : root.slice(0, -1)}\` right now.`
	const reach = sandboxed
		? `They are outside the sandbox, so a command there needs ${desktop ? (desktopChat ? 'the user to open that folder as a project' : 'access the user gives the project') : '`/add dir`'} or the sandbox escape.`
		: filesOffered
			? `They are outside the working directory, so ${fileTools}.`
			: 'They are outside the working directory.'
	const interop = wsl.interop
		? `Windows programs start from the shell through WSL interop, by their \`.exe\` name: \`powershell.exe -NoProfile -Command ...\`, \`cmd.exe /c ...\`, \`explorer.exe .\` (it exits 1 even when it succeeds). Open a Windows program or file with \`powershell.exe -NoProfile -Command Start-Process <path>\`; \`cmd.exe /c start\` holds the call. After opening a program or file for the person, do not check or focus its window with the screen tools unless asked. \`cmd.exe\` started from a Linux directory warns that UNC paths are unsupported and falls back to C:\\Windows, so \`cd\` under \`${root}c\` first or use \`powershell.exe\`. If a name is not found, the Windows side of \`PATH\` was not appended; \`cmd.exe\` is under \`${wslSystem32(root)}\` and \`powershell.exe\` under its \`WindowsPowerShell/v1.0\`.${sandboxed ? ' The sandbox does not mount the Windows drives those programs live on, so running one needs the sandbox escape.' : ''}`
		: 'WSL interop is off here, so Windows `.exe` programs cannot be started from the shell.'
	return [
		`This machine is Windows Subsystem for Linux${wsl.distro ? ` (distro \`${wsl.distro}\`)` : ''}. ${drives} ${reach}`,
		interop,
	]
}

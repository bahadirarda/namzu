import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { z } from 'zod'
import { findDangerousPowerShell } from '../../authorization/powershell-dangerous.js'
import { type PowerShellEdition, lexPowerShellLine } from '../../authorization/powershell-lexer.js'
import { isReadOnlyPowerShellLine } from '../../authorization/powershell-readonly.js'
import { STOPPED_CALL_ADVICE } from '../../compaction/dangling.js'
import { appendDirsToPath } from '../../plugin/bin-path.js'
import { genericLabel } from '../../registry/tool/presentation.js'
import type { ToolDefinition } from '../../types/tool/index.js'
import { withNodeOnPath } from '../../utils/node-on-path.js'
import { tempFilePath } from '../../utils/temp.js'
import { effectivePowerShellWorkingDirectory, powershellCarryKey } from '../carried-directory.js'
import { type CommandShellProbe, hostCommandShell, isWindowsBash } from '../command-shell.js'
import { defineTool } from '../defineTool.js'
import { scrubInheritedEnv } from '../env-scrub.js'
import { withNonInteractiveEnv, withSafeGitConfig } from '../git-config-env.js'
import {
	type PowerShellEditionName,
	type PowerShellShell,
	type PowerShellToolSetting,
	hostPowerShell,
	powershellCommandProblem,
	powershellToolOffering,
	runnablePowerShell,
	wrapPowerShellScript,
} from '../powershell-shell.js'
import { newCwdFile, recordDirectory, reviewedShellWorkingDirectory } from './bash-cwd.js'
import {
	COMMAND_HAS_NO_INPUT,
	DEFAULT_BASH_MAX_BUFFER_BYTES,
	DEFAULT_BASH_TIMEOUT_MS,
	DISABLE_BACKGROUND_TASKS_ENV,
	FOREGROUND_HANDOFF_AFTER_MS,
	LEFT_RUNNING_NOTICE,
	MAX_BASH_TIMEOUT_MS,
	NOTHING_PRINTED_YET,
	backgroundStartedMessage,
	backgroundTasksDisabled,
	commandFacts,
	execHostShell,
	exitCodeLine,
	formatShellOutput,
	handedOffMessage,
	killedBySignalMessage,
	movedToBackgroundMessage,
	shellProgress,
	withLeftRunningNotice,
	withResetNotice,
} from './bash.js'
import { judgePowerShellExit } from './exit-semantics.js'
import { jsonStringEscapes } from './json-string-hint.js'
import { LONG_SLEEP_SECONDS, longSleepRefusal } from './sleep-guard.js'

export const POWERSHELL_TOOL_NAME = 'powershell'

/** The error a direct caller gets when the turn runs in a sandbox. */
export const POWERSHELL_NOT_IN_SANDBOX =
	'PowerShell runs on this computer only; this turn runs in a sandbox. Use bash.'

/** The error a host without a PowerShell-capable job registry gets for `run_in_background`. */
export const POWERSHELL_JOBS_UNSUPPORTED =
	'This host cannot run PowerShell jobs. Run the command in the foreground, or raise `timeout` up to the tool maximum.'

const inputSchema = z.object({
	command: z.string().min(1).describe('The PowerShell command to execute. Required, non-empty.'),
	timeout: z
		.preprocess(
			(v) => (typeof v === 'string' ? Number(v) : v),
			z
				.number()
				.positive()
				.default(DEFAULT_BASH_TIMEOUT_MS)
				.transform((ms) => Math.min(ms, MAX_BASH_TIMEOUT_MS)),
		)
		.describe(
			`Command timeout in milliseconds. Default: ${DEFAULT_BASH_TIMEOUT_MS}, maximum: ${MAX_BASH_TIMEOUT_MS}. For work that legitimately runs longer than the maximum, set run_in_background and end your turn; you are told when it exits. A foreground command still running when the timeout elapses is moved to a background job (and reported as such) instead of being stopped, where the host has background jobs.`,
		),
	description: z
		.string()
		.max(200)
		.optional()
		.describe(
			'Clear, short description of what this command does, in active voice, in the person\'s language: "Run the tests", "List the running services". Do not repeat the command, its flags or file paths. It titles the step and a background job. For a script you wrote, say what it creates or changes.',
		),
	run_in_background: z
		.boolean()
		.optional()
		.describe(
			'Start the command as a background job and return its id at once. You are told when it exits; do not poll. To wait for a condition, run a loop here (`while (-not (Test-Path x)) { Start-Sleep 2 }`) and end your turn. `Start-Job` does not outlive the call; use this parameter.',
		),
})

type PowerShellInput = z.infer<typeof inputSchema>

/** The edition's syntax rules, in the model's words. "unknown" is read as 5.1. */
export function powershellEditionBlock(edition: PowerShellEditionName | 'unknown'): string {
	if (edition === '7') {
		return 'PowerShell edition: PowerShell 7+ (pwsh). `&&`, `||`, `?:`, `??` and `?.` are available. Files are written as UTF-8 without a BOM by default.'
	}
	return `PowerShell edition: ${edition === '5.1' ? 'Windows PowerShell 5.1 (powershell.exe)' : 'unknown, so assume Windows PowerShell 5.1'}. There is no \`&&\`, \`||\`, \`?:\`, \`??\` or \`?.\`: chain with \`A; if ($?) { B }\`. Avoid \`2>&1\` on native programs (it turns stderr into errors and \`$?\` goes false). \`>\` and \`Out-File\` write UTF-16 and \`Set-Content\` writes ANSI: pass \`-Encoding utf8\`, or use the \`write\` tool. \`ConvertFrom-Json\` returns objects, with no \`-AsHashtable\`.`
}

const COMMON_RULES =
	'This tool runs with -NoProfile -NonInteractive and stdin closed: never use Read-Host, Get-Credential, pause or Out-GridView; add -Confirm:$false to a cmdlet that asks, and -Force for hidden or read-only items. Unix habits that fail here: `head`/`tail` are `Select-Object -First/-Last`, `which` is `Get-Command`, `touch` is `New-Item`, `rm -rf` is `Remove-Item -Recurse -Force`, `2>/dev/null` is `2>$null`, `VAR=x cmd` is `$env:VAR = "x"; cmd`, `/tmp` is `$env:TEMP`. Use `-LiteralPath` for paths that may hold `[ ] * ?`, and `& "C:\\Program Files\\App\\app.exe" arg` for a path with spaces. A multi-line string for a program is a single-quoted here-string with the closing `\'@` in column 0. `-ErrorAction SilentlyContinue` hides the error text, not the failure. Use one shell end to end: do not list paths here and delete them through `cmd /c`. Before a recursive delete or move, print the resolved absolute path and check it. Stop a program with `Stop-Process -Id N` using the id from `Get-Process`. A `.ps1` runs under the machine\'s execution policy: if it is blocked, say so; never change the policy.'

/**
 * The description, assembled for one edition. Kept short: it is paid for on
 * every request on a host that offers the tool.
 */
export function powershellToolDescription(
	edition: PowerShellEditionName | 'unknown',
	withBash: boolean,
): string {
	const head =
		'Runs a PowerShell command and returns its output. The working directory persists between calls; variables, functions and aliases do not. Keep it by using absolute paths, not `Set-Location`; use that only when the user asks. Use it for Windows work the file tools cannot do: services, the registry (`HKLM:\\`), processes, .NET, `.ps1` scripts, winget. Read and search with `read`, `grep` and `glob`, not `Get-Content`, `Select-String` or `Get-ChildItem -Recurse`; write with `write` and `edit`, not `Set-Content` or `Out-File`.'
	const tools = withBash
		? 'Use `bash` for git, npm and POSIX tooling; use `powershell` for Windows-native work. A command is written for the tool it is sent to.'
		: 'This tool is the better shell on this computer: prefer it to `bash`.'
	return [
		head,
		powershellEditionBlock(edition),
		COMMON_RULES,
		tools,
		`Fill in \`description\` on every call of this tool only. run_in_background keeps the command running across turns and wakes you when it exits; do not poll its output file. Do not wait with a long foreground Start-Sleep; to wait for a condition, run a loop that checks it with run_in_background. ${COMMAND_HAS_NO_INPUT}`,
	].join(' ')
}

/** The edition of the PowerShell this host would use, for text that names it. */
function hostEdition(): PowerShellEditionName | 'unknown' {
	return hostPowerShell()?.powershellEdition ?? 'unknown'
}

/** The lexer's edition name for the host's PowerShell: `unknown` reads as 5.1, the narrower one. */
function lexEdition(): PowerShellEdition {
	return hostPowerShell()?.powershellEdition === '7' ? '7' : '5.1'
}

/**
 * Whether this exact call only reads. A background job is never read-only, and
 * neither is any line the reader did not read in full and vouch for.
 */
function inputIsReadOnly(input: PowerShellInput | undefined): boolean {
	if (typeof input?.command !== 'string') return false
	if (input.run_in_background === true) return false
	try {
		return isReadOnlyPowerShellLine(input.command, { edition: lexEdition() })
	} catch {
		return false
	}
}

/** The seconds a `Start-Sleep` or `sleep` command waits, or undefined for any other command. */
function sleepSeconds(words: readonly { value: string; kind: string }[]): number | undefined {
	const name = words[0]?.value.toLowerCase()
	if (name !== 'start-sleep' && name !== 'sleep') return undefined
	let seconds: number | undefined
	let scale = 1
	for (let i = 1; i < words.length; i++) {
		const word = words[i]
		if (word === undefined) continue
		const lower = word.value.toLowerCase()
		if (word.kind === 'parameter') {
			if (lower === '-milliseconds' || lower === '-m' || lower === '-ms') scale = 0.001
			continue
		}
		if (/^\d+(?:\.\d+)?$/u.test(word.value)) seconds = Number.parseFloat(word.value)
	}
	return seconds === undefined ? undefined : seconds * scale
}

/**
 * Describes a leading `Start-Sleep` of 25 seconds or more, or a chain of sleeps
 * that adds up to that, or `null`. A sleep inside a script block is not seen:
 * the reader does not enter one.
 */
export function powershellLongSleep(command: string): string | null {
	const lexed = lexPowerShellLine(command, { edition: '7' })
	if (!lexed.complete || lexed.opaque) return null
	let total = 0
	let sleeps = 0
	for (const [index, entry] of lexed.commands.entries()) {
		const seconds = sleepSeconds(entry.words)
		if (seconds === undefined) continue
		if (index === 0 && seconds >= LONG_SLEEP_SECONDS) {
			return lexed.commands.length > 1
				? `Start-Sleep ${seconds} followed by other commands`
				: `standalone Start-Sleep ${seconds}`
		}
		total += seconds
		sleeps++
	}
	return sleeps >= 2 && total >= LONG_SLEEP_SECONDS ? `chained sleeps adding up to ${total}s` : null
}

/** What the model reads when PowerShell says a name is not a command here. */
export function powershellNotFoundHint(stderr: string): string | undefined {
	if (
		!/is not recognized as (?:the name of )?a(?:n)? (?:cmdlet|internal or external command)/iu.test(
			stderr,
		)
	)
		return undefined
	return '[A name in that command is not a PowerShell command or program on this computer. Check its spelling; call a program by its full path with & "C:\\path\\app.exe"; for a Unix tool, use the PowerShell cmdlet or run it through the other shell.]'
}

/** The refusal text for a command the floor stops, in the words `bash` uses. */
export function powershellDangerousRefusal(command: string, reason: string): string {
	return `Dangerous command blocked: "${command}". Why: ${reason}. Nothing ran. Do not retry it or a reworded form; tell the user what you were trying to do and let them run it or decide.`
}

function dangerReason(command: string, directory: string): string | undefined {
	return findDangerousPowerShell(command, { directory, home: homedir() })
}

const PowerShellToolBase = defineTool({
	name: POWERSHELL_TOOL_NAME,
	description: powershellToolDescription('unknown', true),
	inputSchema,
	malformedInputHint: `Required shape: {"command":"..."}. ${jsonStringEscapes('"command"')} A Windows path has backslashes: write each as \\\\ inside the JSON string.`,
	category: 'shell',
	commandArgument: 'command',
	// The shell lexer cannot read PowerShell, so every consumer that reads a line
	// as a shell line sees `cmd` and treats it as opaque. The PowerShell reader is
	// reached through `commandLanguage`.
	commandDialect: () => 'cmd',
	commandLanguage: 'powershell',
	classifierInput: (input: PowerShellInput) =>
		`[powershell ${hostEdition() === 'unknown' ? '5.1' : hostEdition()}] ${input.command}`,
	refuseBeforeReview: async (input: PowerShellInput, context) => {
		const problem = powershellCommandProblem(input.command)
		if (problem !== undefined) return { error: problem }
		const base = effectivePowerShellWorkingDirectory(context.sessionId, context.workingDirectory, {
			sandboxed: context.sandbox !== undefined,
		})
		const floor = dangerReason(input.command, base)
		if (floor !== undefined) return { error: powershellDangerousRefusal(input.command, floor) }
		return undefined
	},
	permissions: ['shell_execute'],
	readOnly: (input: PowerShellInput) => inputIsReadOnly(input),
	destructive: (input: PowerShellInput) =>
		typeof input?.command === 'string' && findDangerousPowerShell(input.command) !== undefined,
	concurrencySafe: (input: PowerShellInput) => inputIsReadOnly(input),
	timeoutMs: MAX_BASH_TIMEOUT_MS + 30_000,

	presentCall(input) {
		if (typeof input.command !== 'string') return undefined
		return {
			kind: 'generic',
			label: genericLabel(input),
			facts: {
				kind: 'command',
				command: input.command,
				shell: 'powershell',
				...(typeof input.description === 'string' && input.description.trim()
					? { description: input.description.replace(/\s+/gu, ' ').trim() }
					: {}),
			},
		}
	},

	async execute(input, context) {
		if (context.sandbox !== undefined) {
			return { success: false, output: '', error: POWERSHELL_NOT_IN_SANDBOX }
		}
		const problem = powershellCommandProblem(input.command)
		if (problem !== undefined) return { success: false, output: '', error: problem }
		const reviewed = reviewedShellWorkingDirectory(context)
		const current = effectivePowerShellWorkingDirectory(
			context.sessionId,
			context.workingDirectory,
			{ sandboxed: false },
		)
		if (reviewed !== undefined && reviewed !== current) {
			return {
				success: false,
				output: '',
				error:
					'Shell working directory changed after this call was reviewed. Nothing ran. Retry the call so its paths can be checked in the current directory.',
			}
		}
		const startDirectory = reviewed ?? current
		const refused = dangerReason(input.command, startDirectory)
		if (refused !== undefined) {
			return {
				success: false,
				output: '',
				error: powershellDangerousRefusal(input.command, refused),
				facts: {
					kind: 'failure',
					reason: 'blocked',
					subject: POWERSHELL_TOOL_NAME,
					note: `This command ${refused.replace(/^it /, '')}.`,
				},
			}
		}
		if (input.run_in_background && backgroundTasksDisabled()) {
			return {
				success: false,
				output: '',
				error: `Background jobs are switched off here (${DISABLE_BACKGROUND_TASKS_ENV}). Run the command in the foreground, or raise \`timeout\` up to the tool maximum.`,
			}
		}
		if (input.run_in_background) {
			if (!context.backgroundJobs) {
				return {
					success: false,
					output: '',
					error:
						'run_in_background was requested, but this host provides no background job registry. Run the command in the foreground, or raise `timeout` up to the tool maximum.',
				}
			}
			if (context.backgroundJobs.supportsShell?.('powershell') !== true) {
				return { success: false, output: '', error: POWERSHELL_JOBS_UNSUPPORTED }
			}
			const jobLabel = input.description?.replace(/\s+/gu, ' ').trim() || undefined
			try {
				const job = context.backgroundJobs.start({
					command: input.command,
					workingDirectory: startDirectory,
					shell: 'powershell',
					...(jobLabel !== undefined ? { description: jobLabel } : {}),
				})
				const startup = await context.backgroundJobs.awaitStarted?.(job.id)
				if (startup?.error !== undefined) {
					return {
						success: false,
						output: '',
						error: `${startup.error} (job ${job.id} did not run).`,
						data: { jobId: job.id, background: true, startFailed: true },
					}
				}
				return {
					success: true,
					output: backgroundStartedMessage(job.id, job.outputFile),
					data: {
						jobId: job.id,
						background: true,
						...(job.outputFile === undefined ? {} : { outputFile: job.outputFile }),
					},
					facts: {
						kind: 'command',
						command: input.command,
						shell: 'powershell',
						background: true,
						jobId: job.id,
					},
					launched: true,
				}
			} catch (err) {
				return {
					success: false,
					output: '',
					error: err instanceof Error ? err.message : String(err),
				}
			}
		}

		const shell: PowerShellShell | undefined = await runnablePowerShell()
		if (shell === undefined) {
			return {
				success: false,
				output: '',
				error:
					'PowerShell could not be started on this computer: no PowerShell was found, or the one found does not run. Use bash instead.',
			}
		}

		const onOutput = shellProgress(context.report, context.abortSignal)
		const inherited = scrubInheritedEnv()
		const adopt = context.backgroundJobs?.adopt?.bind(context.backgroundJobs)
		const adoptLabel = input.description?.replace(/\s+/gu, ' ').trim() || undefined
		const canHandOff = adopt !== undefined && !backgroundTasksDisabled()
		const adoptRunning = (running: {
			child: Parameters<NonNullable<typeof adopt>>[0]['child']
			initialOutput: Parameters<NonNullable<typeof adopt>>[0]['initialOutput']
		}) =>
			adopt?.({
				command: input.command,
				shell: 'powershell',
				...(adoptLabel !== undefined ? { description: adoptLabel } : {}),
				child: running.child,
				workingDirectory: startDirectory,
				initialOutput: running.initialOutput,
			}).id
		let offerTimer: ReturnType<typeof setTimeout> | undefined
		let withdrawOffer: (() => void) | undefined
		const offer = context.backgroundJobs?.registerForeground?.bind(context.backgroundJobs)

		const carryKey =
			typeof context.sessionId === 'string' ? powershellCarryKey(context.sessionId) : undefined
		const cwdFile = carryKey === undefined ? undefined : newCwdFile()
		// Written by the script when a 1 it ends with is the program's own.
		const programStatusFile = tempFilePath(`ps-status-${randomUUID()}`)
		let settled = false
		const settle = async (): Promise<string | undefined> => {
			if (cwdFile === undefined || carryKey === undefined) return undefined
			settled = true
			return recordDirectory(carryKey, cwdFile, context, context.workingDirectoryChanged)
		}

		try {
			const {
				stdout,
				stderr,
				stdoutBytes,
				stderrBytes,
				backgroundedJobId,
				backgroundedBy,
				leftRunning,
			} = await execHostShell(wrapPowerShellScript(input.command, cwdFile, programStatusFile), {
				cwd: startDirectory,
				timeout: input.timeout,
				shell,
				env: withSafeGitConfig(
					withNonInteractiveEnv(
						appendDirsToPath(
							withNodeOnPath({ ...inherited.env, ...context.env }),
							context.pluginBinDirs?.() ?? [],
						),
					),
				),
				maxBuffer: DEFAULT_BASH_MAX_BUFFER_BYTES,
				signal: context.abortSignal,
				onOutput,
				...(canHandOff
					? {
							onTimeout: adoptRunning,
							adopt: adoptRunning,
							...(offer
								? {
										onRunning: (control: {
											background(reason: 'user' | 'message'): boolean
										}) => {
											offerTimer = setTimeout(() => {
												withdrawOffer = offer({
													command: input.command,
													background: (reason) => control.background(reason),
												})
											}, FOREGROUND_HANDOFF_AFTER_MS)
											offerTimer.unref?.()
										},
									}
								: {}),
						}
					: {}),
			})
			if (backgroundedJobId !== undefined) {
				const timedOut = backgroundedBy === 'timeout'
				return {
					success: true,
					output: [
						formatShellOutput(stdout, stderr) || NOTHING_PRINTED_YET,
						timedOut || backgroundedBy === undefined
							? movedToBackgroundMessage(backgroundedJobId, input.timeout)
							: handedOffMessage(backgroundedJobId, backgroundedBy),
					]
						.filter(Boolean)
						.join('\n\n'),
					data: {
						jobId: backgroundedJobId,
						background: true,
						...(timedOut || backgroundedBy === undefined ? { timedOut: true } : {}),
						movedToBackground: true,
						...(backgroundedBy ? { backgroundedBy } : {}),
					},
					facts: {
						kind: 'command',
						command: input.command,
						shell: 'powershell',
						background: true,
						continued: true,
						jobId: backgroundedJobId,
						...(timedOut || backgroundedBy === undefined ? { timeLimitMs: input.timeout } : {}),
					},
				}
			}
			onOutput?.ended(false)
			const reset = await settle()
			return {
				success: true,
				output: withResetNotice(
					withLeftRunningNotice(formatShellOutput(stdout, stderr) || '(no output)', leftRunning),
					reset,
				),
				data: { exitCode: 0, ...(leftRunning === true ? { leftRunning: true } : {}) },
				facts: commandFacts({
					command: input.command,
					exitCode: 0,
					stdout,
					stderr,
					stdoutBytes,
					stderrBytes,
					shell: 'powershell',
				}),
			}
		} catch (err) {
			const failure = err as NodeJS.ErrnoException & {
				stdout?: string
				stderr?: string
				stdoutBytes?: number
				stderrBytes?: number
				stdoutTruncated?: boolean
				stderrTruncated?: boolean
				code?: number | string
				killed?: boolean
				signal?: string
				timedOut?: boolean
				leftRunning?: boolean
			}
			if (context.abortSignal?.aborted) throw err
			const timedOut = failure.timedOut === true
			// `ErrnoException` types `code` as text; a command that ran and failed carries a number there.
			const code: unknown = failure.code
			const exitCode = typeof code === 'number' ? code : undefined
			const clipped = [
				failure.stdoutTruncated ? 'stdout' : '',
				failure.stderrTruncated ? 'stderr' : '',
			].filter(Boolean)
			// A search that found nothing answered the question, as it does under bash. A 1 that is
			// PowerShell's own (a program that is not installed) stays a failure.
			const judged =
				timedOut || exitCode === undefined || !existsSync(programStatusFile)
					? undefined
					: judgePowerShellExit(input.command, exitCode)
			const answered = judged !== undefined && !judged.isError
			onOutput?.ended(!answered)
			const reset = await settle()
			const output = [
				formatShellOutput(failure.stdout, failure.stderr),
				clipped.length > 0
					? `[${clipped.join(' and ')} ${clipped.length === 1 ? 'was' : 'were'} truncated by the host output cap. The omitted output is unavailable in this result.]`
					: '',
				failure.leftRunning === true ? LEFT_RUNNING_NOTICE : '',
				powershellNotFoundHint(failure.stderr ?? '') ?? '',
				answered && exitCode !== undefined ? exitCodeLine(exitCode, judged?.note) : '',
			]
				.filter(Boolean)
				.join('\n\n')
			return {
				success: answered,
				output: withResetNotice(output || '(no output)', reset),
				data: {
					...(exitCode !== undefined ? { exitCode } : {}),
					...(judged?.note ? { exitNote: judged.note } : {}),
					...(inherited.dropped.length > 0 ? { withheldEnv: inherited.dropped.length } : {}),
					timedOut,
					stdoutTruncated: failure.stdoutTruncated ?? false,
					stderrTruncated: failure.stderrTruncated ?? false,
					...(failure.signal ? { signal: failure.signal } : {}),
				},
				error: answered
					? undefined
					: timedOut
						? `Command timed out after ${input.timeout}ms. Any output it produced before the deadline is above.${timeLimitNote(input)}`
						: exitCode !== undefined
							? `Command exited with code ${exitCode}`
							: failure.message.startsWith('Command failed')
								? failure.signal
									? killedBySignalMessage(failure.signal)
									: failure.message
								: `Command failed: ${failure.message}`,
				facts: commandFacts({
					command: input.command,
					...(exitCode !== undefined ? { exitCode } : {}),
					...(judged?.note ? { exitNote: judged.note } : {}),
					timedOut,
					...(failure.signal ? { signal: failure.signal } : {}),
					stdout: failure.stdout ?? '',
					stderr: failure.stderr ?? '',
					...(failure.stdoutBytes !== undefined ? { stdoutBytes: failure.stdoutBytes } : {}),
					...(failure.stderrBytes !== undefined ? { stderrBytes: failure.stderrBytes } : {}),
					shell: 'powershell',
				}),
			}
		} finally {
			if (cwdFile !== undefined && !settled) await rm(cwdFile, { force: true })
			await rm(programStatusFile, { force: true })
			if (offerTimer !== undefined) clearTimeout(offerTimer)
			withdrawOffer?.()
		}
	},
})

/** What the model is told when a long wait is refused. */
export function powershellSleepRefusal(what: string): string {
	return `${longSleepRefusal(what).replace(
		'run a background until-loop (`until <check>; do sleep 2; done`)',
		'run a background loop (`while (-not (Test-Path x)) { Start-Sleep 2 }`)',
	)}`
}

/** What a command the time limit killed adds: what it had done stands, unless it only reads. */
function timeLimitNote(input: PowerShellInput): string {
	return inputIsReadOnly(input) ? '' : ` ${STOPPED_CALL_ADVICE}`
}

/**
 * The tool, whose description names the edition of the PowerShell this host
 * runs and whether `bash` is Git Bash. Resolved on first read, not at import:
 * finding PowerShell runs `where.exe`, which a program that only imports the
 * SDK must not pay for.
 */
export const PowerShellTool: typeof PowerShellToolBase = Object.defineProperty(
	{ ...PowerShellToolBase },
	'description',
	{
		enumerable: true,
		configurable: true,
		get: () => powershellToolDescription(hostEdition(), isWindowsBash(hostCommandShell())),
	},
)

/**
 * The tools a host adds to `getBuiltinTools()` for PowerShell: the one tool, or
 * nothing. On Windows it is offered wherever a PowerShell is found, next to
 * `bash`; elsewhere only when asked for (`NAMZU_POWERSHELL_TOOL=1` or the
 * `tools.powershell` setting `on`). A sandboxed turn never gets it.
 */
export function getPowerShellTools(
	options: {
		readonly setting?: PowerShellToolSetting
		readonly sandboxed?: boolean
		/** What the machine is, for a test that fakes a host; absent reads the real one. */
		readonly probe?: CommandShellProbe
	} = {},
): ToolDefinition[] {
	return powershellToolOffering(options).offered ? [PowerShellTool as ToolDefinition] : []
}

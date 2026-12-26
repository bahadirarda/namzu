/**
 * The command a project runs in each new worktree, such as installing its
 * dependencies. It runs with the person's own authority, as a hook does, so one
 * the folder's files declare runs only once approved (see the config loader,
 * which leaves any other out).
 */

import { execHostShell, hostCommandShell } from '@namzu/sdk'
import {
	loadBootstrapConfigWithProvenance,
	loadConfig,
	withHookProblemSink,
} from '../../config/load.js'
import { isTrusted } from '../trust/store.js'
import { projectFolderOf } from './copy-registry.js'

/** How long a setup command may take before it is stopped. */
export const SETUP_COMMAND_TIMEOUT_MS = 10 * 60_000
/** How much of what it printed is kept: the end, where a failure says why. */
const OUTPUT_CHARS = 4_000

export interface SetupOutcome {
	readonly command: string
	readonly ok: boolean
	/** Absent when it was stopped or could not start. */
	readonly exitCode?: number
	readonly timedOut?: true
	/** A program it started was still running when it ended. */
	readonly leftRunning?: true
	/** The end of what it printed. */
	readonly output: string
}

/** The setup command in force for work in `folder`, or none. */
export function setupCommandOf(folder: string): string | undefined {
	// A folder that is not trusted gives no command of its own, however it was approved before.
	const trusted = isTrusted(folder) || isTrusted(projectFolderOf(folder))
	const command = withHookProblemSink(
		() => undefined,
		() =>
			trusted
				? loadConfig({ cwd: folder })
				: loadBootstrapConfigWithProvenance({ cwd: folder }).config,
	).worktrees?.setupCommand?.trim()
	return command ? command : undefined
}

export async function runSetupCommand(
	command: string,
	cwd: string,
	timeoutMs = SETUP_COMMAND_TIMEOUT_MS,
): Promise<SetupOutcome> {
	let output = ''
	const append = (text: string) => {
		output = `${output}${text}`.slice(-OUTPUT_CHARS)
	}
	try {
		const ran = await execHostShell(command, {
			cwd,
			// No keyboard: a program that would ask must not wait for an answer.
			env: { ...process.env, GIT_EDITOR: 'true', GIT_TERMINAL_PROMPT: '0' },
			timeout: timeoutMs,
			maxBuffer: 1024 * 1024,
			mergeStderr: true,
			shell: hostCommandShell(),
			onOutput: ({ data }) => append(data),
		})
		return {
			command,
			ok: true,
			exitCode: 0,
			output,
			...(ran.leftRunning ? { leftRunning: true as const } : {}),
		}
	} catch (error) {
		const failure = error as Error & {
			code?: number | string
			timedOut?: boolean
			leftRunning?: boolean
		}
		if (!output && typeof failure.code !== 'number') append(failure.message)
		return {
			command,
			ok: false,
			...(typeof failure.code === 'number' ? { exitCode: failure.code } : {}),
			...(failure.timedOut === true ? { timedOut: true as const } : {}),
			...(failure.leftRunning === true ? { leftRunning: true as const } : {}),
			output,
		}
	}
}

/** The failure as one block a person reads: what ran, how it ended, the end of its output. */
export function setupFailureText(outcome: SetupOutcome): string {
	const ended = outcome.timedOut
		? 'was stopped after taking too long'
		: outcome.exitCode === undefined
			? 'did not finish'
			: `failed with exit code ${outcome.exitCode}`
	const printed = outcome.output.trimEnd()
	return `The worktree's setup command ${ended}: ${outcome.command}${printed ? `\n${printed}` : ''}`
}

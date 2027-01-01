/** The lines App says and the small answers its parts ask of a setting, a model or a request. */

import type { SessionGoal } from '@namzu/sdk'

import { ConfigLoadError, loadConfigWithProvenance } from '../config/load.js'
import { accountRemoved } from '../integrations/providers/account-detected.js'
import {
	type DetectedProvider,
	type Preferences,
	primaryProvider,
	readPreferences,
	writePreferences,
} from '../integrations/providers/index.js'
import { settleShellRecord } from '../integrations/sessions/pending-shell.js'
import type { ComposerDraft, SubmitMeta } from './Composer.js'
import { credentialGap } from './agent.js'
import type { LifecyclePhase, PendingPermission, ShellRecord } from './app-state.js'
import { explainFailure, isMachineError } from './plain-failure.js'
import { debugRequested } from './plain-interruption.js'
import { preferencesToSave, withoutAccounts } from './provider-selection.js'
import { shellEscapeCommand } from './shell-escape.js'
import { type StartupStage, startupHint } from './startup-input.js'
import type { TuiContext } from './types.js'

/** The footer notice that says what auto mode does; leaving the mode takes it away. */
export const AUTO_MODE_NOTICE_KEY = 'auto-mode'

/** How long after a model pick its effort chooser may still open by itself. */
export const EFFORT_CHOOSER_PATIENCE_MS = 3_000

/** Shown in the plan box when there is no longer a text in the file to approve. */
export const PLAN_GONE_NOTICE = 'The plan file is empty or missing. Write it again, or press esc.'

/** A turn holds these records' text, so their files have nothing left to keep. */
export function settleShellRecords(records: readonly ShellRecord[]): void {
	for (const record of records)
		if (record.stored && record.dir) settleShellRecord(record.dir, record.id)
}

/** A model as a `pre_model_switch` or `post_model_switch` hook is told it: `provider/model`, or just `auto`. */
/** Whether another program on this computer is signed in to the same service. */
export function hasBorrowedSignIn(found: DetectedProvider | null): boolean {
	return [found?.source, ...(found?.alternatives ?? [])].some(
		(source) =>
			source?.kind === 'claude-file' ||
			source?.kind === 'codex-file' ||
			source?.kind === 'keychain',
	)
}

export function modelSwitchLabel(
	provider: string | undefined,
	model: string | null | undefined,
): string {
	const name = model ?? 'unknown'
	return provider === undefined || provider === name ? name : `${provider}/${name}`
}

/** A model as the person reads it in a line of words. */
export function modelSwitchWords(to: {
	readonly id: string
	readonly model: string
}): string {
	return to.id === to.model ? to.model : `${to.id} · ${to.model}`
}

/** A line handed back to the box: a `!` command returns in shell mode, its `!` left off. */
export function boxLine(value: string, meta: SubmitMeta): Omit<ComposerDraft, 'token'> {
	const sent = meta.source === 'composer' ? meta : undefined
	return shellEscapeCommand(value) !== null && !sent?.literal && !sent?.words
		? { text: value.slice(1), shell: true }
		: {
				text: value,
				...(sent?.pasted ? { pasted: sent.pasted } : {}),
				...(sent?.words ? { words: true } : {}),
			}
}

/** Save the picked provider and model as what the next launch starts on. */
export function savePrimaryAsDefault(
	prefs: Preferences,
	detected: readonly DetectedProvider[],
): void {
	const file = readPreferences()
	const saved = preferencesToSave(
		prefs,
		file.status === 'ok'
			? withoutAccounts(file.prefs, prefs.providers[0]?.id ?? '', accountRemoved)
			: null,
	)
	// One that was on this session's account and cannot start without it is no default
	// to save: the file keeps the last.
	if (
		saved.providers[0]?.account === prefs.providers[0]?.account ||
		credentialGap(saved, detected) === null
	)
		writePreferences(saved)
}

/** A line that ends without a full stop, followed by a sentence when there is one. */
export const sentenceAfter = (text: string): string => (text ? `.${text}` : '')

/**
 * The tool servers a conversation runs now: what the files and the switches say, under the ones this
 * launch named. Undefined where the launch's table is the only one, or the settings do not read.
 */
export function currentToolServers(now: TuiContext) {
	if (now.strictMcpConfig || now.palId || !now.configOptions) return undefined
	const profile = now.configDebug?.selectedProfile?.name
	try {
		const loaded = loadConfigWithProvenance({
			...now.configOptions,
			cwd: now.cwd,
			...(profile ? { profile } : {}),
		})
		return {
			off: loaded.toolServers?.off ?? [],
			servers: { ...loaded.config.mcpServers, ...now.launchMcpServers },
		}
	} catch {
		return undefined
	}
}

/** The model a set of preferences starts, whichever account runs it. */
export function modelOf(preferences: Preferences): string {
	const { id, model } = primaryProvider(preferences)
	return `${id}/${model ?? ''}`
}

/**
 * The notice for a project whose settings could not be applied. A config file
 * that is not valid JSON has Namzu's own sentence already (file, line, column,
 * what to do); the parser's wording follows it only under `--debug`.
 */
/**
 * The gutter glyph of the sentence that stops startup: blank, so the sentence
 * starts at the same column as the rest without a dot in front of it. The
 * system dot marks a note between turns, and this is not one.
 */
export const STARTUP_STOP_GLYPH = ' '

export const ACCOUNT_CHANGED_WHILE_READING =
	'The account changed while the usage limits were being read. Run /usage again.'

export const ACCOUNT_REMOVED_NOTICE =
	'The account this conversation used was removed. It continues on your usual sign-in.'

export function projectSettingsFailure(err: unknown): string {
	if (err instanceof ConfigLoadError && err.complete) {
		const raw = err.cause instanceof Error ? err.cause.message : undefined
		return raw && debugRequested() ? `${err.message}\n${raw}` : err.message
	}
	return err instanceof Error && err.message && !isMachineError(err)
		? `Could not apply this project’s settings. ${err.message}`
		: explainFailure(err, 'Could not apply this project’s settings.')
}

/** One line for a background job that ended, for the transcript and the next turn. */
export function describeJobExit(job: {
	readonly jobId: string
	readonly command: string
	readonly status: 'exited' | 'killed'
	readonly exitCode?: number
	readonly signal?: string
}): string {
	const outcome =
		job.status === 'killed'
			? 'was stopped'
			: `exited ${job.exitCode ?? '?'}${job.signal ? ` (${job.signal})` : ''}`
	return `background job ${job.jobId} (${job.command}) ${outcome}`
}

/**
 * The footer's key hint for the screens that have no box of their own. A
 * picker or prompt prints its hints inside its box instead (see `boxOwnsKeys`).
 */
export function hintForPhase(
	phase: LifecyclePhase,
	state: 'idle' | 'thinking' | 'tool' | 'awaiting-permission',
	/** Whether the active-turn composer contains text, a paste, or an attachment. */
	hasDraft = false,
	startStage: StartupStage = 'starting',
	startupWaiting = false,
): string {
	if (phase === 'probing') return startupHint(startStage, startupWaiting)
	if (phase === 'unhealthy') return 'esc or Ctrl+C exit'
	if (state !== 'idle') return hasDraft ? 'enter queue · tab after reply · esc interrupt' : ''
	// The composer already points to /help. Keeping the complete key list in
	// every idle frame made ordinary conversation read like a permanent setup
	// screen; only state-specific actions belong in the footer.
	return ''
}

export function goalStatusLabel(goal: SessionGoal | null, armed: boolean): string | null {
	if (!goal) return null
	switch (goal.phase) {
		case 'active':
			return armed ? 'Pursuing goal' : 'Goal paused (/goal resume)'
		case 'paused':
			return 'Goal paused (/goal resume)'
		case 'blocked':
			return 'Goal stalled (/goal resume)'
		case 'complete':
			return 'Goal achieved'
	}
}

/**
 * The child session a tool review came from, when it is not this
 * conversation's own turn: what names the agent asking in the prompt. Read by
 * field, because the review request names its session only when the kernel
 * attributes it.
 */
export function reviewSource(
	request: object | null | undefined,
	currentSessionId: string | undefined,
): string | undefined {
	const sessionId = (request as { readonly sessionId?: unknown } | null | undefined)?.sessionId
	return typeof sessionId === 'string' && sessionId !== currentSessionId ? sessionId : undefined
}

/**
 * Whether a plain No to this question ends the turn: the person's own
 * conversation, asked about one call at a time. A whole-batch question (the
 * first look at the screen, a scheduled run's) and any other agent's request
 * are refused for that request alone.
 */
export function endsTurnOnNo(pending: PendingPermission): boolean {
	return pending.perCall === true && pending.batchOnly !== true && pending.screenConsent !== true
}

/** The model identity, with the account after it when the conversation has one worth naming. */
export function withAccountLabel(
	model: string | null,
	provider: string | null,
	account: string | undefined,
): string | null {
	const base = model ?? provider
	return account === undefined || base === null ? model : `${base} · ${account}`
}

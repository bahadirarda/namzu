/**
 * What the `/schedule` task screen's keys do. Each goes through the same function the typed command
 * uses, so a confirmation, an edit or a removal made here is the same one.
 */

import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { describeSchedule, hostTimeZone } from '@namzu/sdk'
import { foldHistory, readHistory } from '../../schedule/store/history.js'
import { confirmationHolds, readJob } from '../../schedule/store/jobs.js'
import { readState } from '../../schedule/store/state.js'
import { storedScheduleTimeZone } from '../../schedule/time-zone.js'
import { visibleScheduleMessage } from '../../schedule/visible-source.js'
import type { ScheduleCommandContext } from './host-commands.js'
import { openRunWords, serviceHomeNote } from './open-run.js'
import type { EditField, ScreenEffect, ScreenJob } from './screen.js'

/** The scheduler's own steps, loaded when one is taken: no first screen needs them. */
const lifecycle = () => import('../../schedule/commands/lifecycle.js')
const commands = () => import('./host-commands.js')

export interface ScreenActionResult {
	/** Shown on the screen. */
	readonly notice?: string
	/** Open this run's conversation here; `waiting` then asks what the run is waiting for. */
	readonly resume?: { readonly sessionId: string; readonly waiting: boolean }
	/** Leave the screen and put this in the conversation, where a command can be copied. */
	readonly say?: string
	/** A value to type before the change can be made. */
	readonly prompt?: {
		readonly title: string
		readonly placeholder: string
		readonly initialValue: string
		readonly field: EditField
	}
}

/** Run a typed command's code and keep what it says for the screen. */
async function collected(
	ctx: ScheduleCommandContext,
	run: (ctx: ScheduleCommandContext) => Promise<void>,
): Promise<ScreenActionResult> {
	const said: string[] = []
	await run({
		...ctx,
		// With no review overlay the proposal is printed here, and has to reach the conversation.
		say: ctx.review ? (text) => said.push(text) : ctx.say,
	})
	return said.length > 0 ? { notice: said.join('\n') } : {}
}

/** The words that name this job's home to a typed command. */
function homeFlags(ctx: ScheduleCommandContext, entry: ScreenJob): string[] {
	return entry.at.service ? ['--service', entry.at.service] : ['--home', ctx.home]
}

function canonical(path: string): string {
	try {
		return realpathSync(path)
	} catch {
		return resolve(path)
	}
}

/**
 * The conversation of a run: opened here when it belongs to this folder and home, and otherwise the
 * command that opens it.
 */
function openRun(
	ctx: ScheduleCommandContext,
	entry: ScreenJob,
	runId: string | undefined,
): ScreenActionResult {
	const { job, at } = entry
	const state = readState(at.paths, job.id)
	const active = state.activeRun
	const records = foldHistory(readHistory(at.paths, job.id))
	// Without a run named: what waits for the person first, else the newest that has a conversation.
	const wanted = runId ?? (active?.status === 'awaiting-approval' ? active.runId : undefined)
	const record = records.find(
		(r) => r.kind === 'run' && (wanted ? r.runId === wanted : r.sessionId !== undefined),
	)
	if (!wanted && active?.status === 'running')
		return {
			notice:
				'This run is still working; its conversation can be opened when it finishes. h lists earlier runs.',
		}
	if (record?.kind !== 'run' || !record.sessionId)
		return { notice: 'No run of this task has a conversation to open yet.' }
	const words = openRunWords(job, state)(record)
	if (record.status === 'running') return { notice: words ?? 'This run is still working.' }
	const here =
		!at.service &&
		canonical(ctx.cwd) === job.folder.canonical &&
		!state.archivedSessions?.includes(record.sessionId)
	if (!here) {
		const note = serviceHomeNote(at)
		return {
			say: visibleScheduleMessage(
				[`A run of ${job.name} — ${words}`, ...(note ? [note] : [])].join('\n'),
			),
		}
	}
	return {
		resume: {
			sessionId: record.sessionId,
			waiting: active?.status === 'awaiting-approval' && active.runId === record.runId,
		},
	}
}

async function changeValue(
	ctx: ScheduleCommandContext,
	entry: ScreenJob,
	flags: readonly string[],
	hold: boolean,
): Promise<ScreenActionResult> {
	const { editScheduledJob } = await commands()
	return collected(ctx, (quiet) =>
		editScheduledJob(
			quiet,
			{ id: entry.job.id, paths: entry.at.paths, service: entry.at.service },
			hold ? [...flags, '--pending'] : flags,
		),
	)
}

/** The value typed for a field, saved after its review. */
export async function applyScreenValue(
	ctx: ScheduleCommandContext,
	entry: ScreenJob,
	field: EditField,
	value: string,
	hold: boolean,
): Promise<ScreenActionResult> {
	const flag = field === 'when' ? '--when' : field === 'expires' ? '--expires' : '--prompt'
	return changeValue(ctx, entry, [flag, value], hold)
}

export async function runScreenEffect(
	ctx: ScheduleCommandContext,
	entry: ScreenJob,
	effect: ScreenEffect,
): Promise<ScreenActionResult> {
	const { paths } = entry.at
	const job = readJob(paths, entry.job.id)
	if (!job) return { notice: `${entry.job.name} is gone.` }
	const confirm = async () => {
		const { runScheduleCommand } = await commands()
		return collected(ctx, (quiet) =>
			runScheduleCommand(['confirm', job.id, ...homeFlags(ctx, entry)], quiet),
		)
	}
	switch (effect.kind) {
		case 'toggle': {
			if (job.state === 'completed' || job.state === 'expired')
				return {
					notice:
						'It has finished. Give it a new time (e) to schedule it again, or run it once (r).',
				}
			// Switching off always works; switching on goes through the confirmation it needs.
			if (job.state === 'active')
				return { notice: (await lifecycle()).pauseJob(paths, job).message }
			if (job.state !== 'paused' || entry.needsConfirm || !confirmationHolds(job)) return confirm()
			return { notice: (await lifecycle()).pauseJob(paths, job, true).message }
		}
		case 'run':
			return { notice: (await (await lifecycle()).queueRunNow(paths, job)).message }
		case 'confirm':
			return confirm()
		case 'apply':
		case 'drop': {
			const { runScheduleCommand } = await commands()
			return collected(ctx, (quiet) =>
				runScheduleCommand(['pending', effect.kind, job.id, ...homeFlags(ctx, entry)], quiet),
			)
		}
		case 'remove': {
			const state = readState(paths, job.id)
			const busy = Boolean(state.activeRun || state.deliveryPending?.length)
			// The question named what would be lost; anything new since then is asked about again.
			if (busy && !entry.state.activeRun && !entry.state.deliveryPending?.length)
				return { notice: 'A run started meanwhile. Press d again to remove it.' }
			return { notice: (await (await lifecycle()).performRemove(paths, job, state, busy)).message }
		}
		case 'open':
			return openRun(ctx, entry, effect.runId)
		case 'edit': {
			const { field, hold } = effect
			if (field === 'read-only' || field === 'edit-in-folder')
				return changeValue(ctx, entry, ['--permissions', field], hold)
			if (field === 'notify')
				return changeValue(ctx, entry, ['--notify-finished', String(!job.notify.finished)], hold)
			if (field === 'model') {
				if (!ctx.model) return { notice: 'This conversation has no model yet; pick one first.' }
				const model = `${ctx.model.provider}${ctx.model.model ? `/${ctx.model.model}` : ''}`
				return changeValue(ctx, entry, ['--model', model], hold)
			}
			if (field === 'prompt') {
				if (job.prompt.includes('\n'))
					return {
						notice: `These instructions have several lines. Put the new ones in a file and type: /schedule edit ${job.name} --prompt-file <file>`,
					}
				return {
					prompt: {
						title: `New instructions for ${job.name}`,
						placeholder: 'What the run should do',
						initialValue: job.prompt,
						field,
					},
				}
			}
			if (field === 'expires')
				return {
					prompt: {
						title: `End date of ${job.name}`,
						placeholder: 'in 7d, at 2027-01-31 17:00, or never',
						initialValue: '',
						field,
					},
				}
			const tz = storedScheduleTimeZone(job.schedule) ?? hostTimeZone()
			return {
				prompt: {
					title: `When ${job.name} runs (now: ${describeSchedule(job.schedule, { tz })})`,
					placeholder: 'every 2h, in 30m, at 09:00, or 0 9 * * 1-5',
					initialValue: '',
					field,
				},
			}
		}
	}
}

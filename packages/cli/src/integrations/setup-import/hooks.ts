/**
 * Another program's hooks, written where Namzu reads its own: the person's settings file, or this
 * computer's settings for one folder, where each new hook waits for the person's approval as any
 * hook a folder declares does.
 */

import { existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'

import { isMap, isSeq, parseDocument } from 'yaml'

import { hookEventForKey, hooksOfElement, isHookGroup } from '../../config/hook-common-shape.js'
import { hookIdentity } from '../../config/hook-layers.js'
import { readPluginHookEntries } from '../../config/load.js'
import { folderConfigFiles } from '../../config/project-files.js'
import {
	type UserConfigWriteOptions,
	editUserConfigDocument,
	userConfigPath,
} from '../../config/user-config.js'
import {
	TRACKED_LOCAL_SETTINGS,
	ensureLocalConfigIgnored,
	localSettingsTracked,
	logIgnoreOutcome,
	updateLocalSettings,
} from '../../permissions/local-settings.js'
import { settingsBaseline } from '../mcp/project-approval.js'
import { addressWithoutSecrets } from '../mcp/user-config.js'
import { readTrustedDirsAtStateRoot } from '../trust/store.js'
import {
	ENV_REFERENCE,
	VALUE_IN_FILE,
	argumentHoldsSecret,
	holdsSecret,
	isReference,
	plainSettingValue,
	writesCredential,
} from './secrets.js'
import type { SetupLeftOut, WriteOutcome } from './types.js'

export interface FoundHook {
	/** The event, matcher and what runs, as the list shows it. */
	readonly name: string
	/** The event's name as the source wrote it. */
	readonly key: string
	/** One group holding this one hook. */
	readonly group: Record<string, unknown>
	readonly identities: readonly string[]
}

const isMapping = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === 'object' && !Array.isArray(value)

/** The entries of a `hooks` object as the settings reader takes them, each by what makes it itself. */
function identities(hooks: unknown, file: string, problems?: string[]): string[] {
	if (!isMapping(hooks)) return []
	try {
		const read = readPluginHookEntries(
			hooks,
			{ file, path: file },
			(_file, _event, _severity, text) => problems?.push(text),
		)
		return Object.entries(read).flatMap(([event, entries]) =>
			(entries ?? []).map((entry) => hookIdentity(event, entry)),
		)
	} catch (error) {
		problems?.push(error instanceof Error ? error.message : 'it cannot be read')
		return []
	}
}

/** The hooks Namzu already has: the person's own, and this folder's. */
export function existingHooks(
	project: string | undefined,
	opts: UserConfigWriteOptions,
): Set<string> {
	const held = new Set<string>()
	const user = userConfigPath(opts)
	if (existsSync(user)) {
		const doc = parseDocument(readFileSync(user, 'utf8'))
		const whole = doc.errors.length === 0 ? (doc.toJSON() as unknown) : undefined
		if (isMapping(whole)) for (const one of identities(whole.hooks, user)) held.add(one)
	}
	if (project !== undefined)
		for (const file of folderConfigFiles(project)) {
			let whole: unknown
			try {
				whole = JSON.parse(readFileSync(file.path, 'utf8'))
			} catch {
				continue
			}
			if (isMapping(whole)) for (const one of identities(whole.hooks, file.path)) held.add(one)
		}
	return held
}

const shorten = (text: string): string => {
	const line = text.replace(/\s+/g, ' ').trim()
	return line.length > 120 ? `${line.slice(0, 119)}…` : line
}

function runs(hook: Record<string, unknown>): string {
	if (typeof hook.command === 'string')
		return [hook.command, ...(Array.isArray(hook.args) ? hook.args : [])].join(' ')
	if (typeof hook.url === 'string') return hook.url
	if (typeof hook.prompt === 'string') return hook.prompt
	if (typeof hook.server === 'string') return `${hook.server} ${String(hook.tool ?? '')}`
	return String(hook.type ?? 'hook')
}

/** Whether what the hook runs, or a setting handed to it, writes a key, token or password out. */
function holdsValue(hook: Record<string, unknown>): boolean {
	const { env: _env, headers: _headers, ...rest } = hook
	const url = typeof hook.url === 'string' ? hook.url : undefined
	const words = [
		...(typeof hook.command === 'string' ? [hook.command] : []),
		...(Array.isArray(hook.args) ? hook.args.filter((arg) => typeof arg === 'string') : []),
	]
	return (
		holdsSecret(runs(hook)) ||
		argumentHoldsSecret(words) ||
		(url !== undefined && addressWithoutSecrets(url) !== url) ||
		writesCredential(rest)
	)
}

/** A copy of the hook without the settings that hold a value; each one left out is named. */
function withoutValues(
	hook: Record<string, unknown>,
	name: string,
	leftOut: SetupLeftOut[],
): Record<string, unknown> {
	const out = { ...hook }
	for (const [setting, keeps] of [
		[
			'env',
			(key: string, value: string) => ENV_REFERENCE.test(value) || plainSettingValue(key, value),
		],
		['headers', (_key: string, value: string) => isReference(value) && !holdsSecret(value)],
	] as const) {
		const map = out[setting]
		if (!isMapping(map)) continue
		const kept = Object.entries(map).filter(([key, value]) => {
			if (typeof value === 'string' && keeps(key, value)) return true
			leftOut.push({ name: `${name}: ${key}`, reason: VALUE_IN_FILE })
			return false
		})
		if (kept.length > 0) out[setting] = Object.fromEntries(kept)
		else delete out[setting]
	}
	return out
}

/** The hooks of one settings object; `held` are the ones Namzu has, which are not listed again. */
export function readHooks(
	settings: Record<string, unknown>,
	file: string,
	held: ReadonlySet<string>,
): { hooks: FoundHook[]; leftOut: SetupLeftOut[] } {
	const hooks: FoundHook[] = []
	const leftOut: SetupLeftOut[] = []
	if (!isMapping(settings.hooks)) return { hooks, leftOut }
	if (settings.disableAllHooks === true)
		return { hooks, leftOut: [{ name: 'hooks', reason: 'they are turned off there' }] }
	// Entries this file repeats are taken once.
	const here = new Set<string>()
	for (const [key, list] of Object.entries(settings.hooks)) {
		if (!hookEventForKey(key)) {
			leftOut.push({ name: key, reason: 'Namzu has no hook event of this name' })
			continue
		}
		if (!Array.isArray(list)) {
			leftOut.push({ name: key, reason: 'its hooks cannot be read' })
			continue
		}
		let position = 0
		for (const element of list) {
			const matcher = isHookGroup(element) ? element.matcher : undefined
			for (const raw of hooksOfElement(element)) {
				const at = `${key}${typeof matcher === 'string' && matcher ? ` ${matcher}` : ''}`
				position += 1
				if (!isMapping(raw)) {
					leftOut.push({ name: at, reason: 'its entry cannot be read' })
					continue
				}
				const name = `${at}: ${shorten(runs(raw))}`
				if (holdsValue(raw)) {
					// Its command cannot be shown, so it is told apart by where it stands.
					leftOut.push({
						name: `${at} (${basename(file)}, number ${position})`,
						reason: 'what it runs holds a key or token',
					})
					continue
				}
				const dropped: SetupLeftOut[] = []
				const group = {
					...(isHookGroup(element) ? element : {}),
					hooks: [withoutValues(raw, name, dropped)],
				}
				const problems: string[] = []
				const own = identities({ [key]: [group] }, file, problems)
				if (own.length === 0) {
					leftOut.push({ name, reason: problems[0] ?? 'Namzu cannot run it' })
					continue
				}
				if (own.every((one) => held.has(one) || here.has(one))) continue
				for (const one of own) here.add(one)
				leftOut.push(...dropped)
				const twin = hooks.filter((hook) => hook.name === name || hook.name.startsWith(`${name} (`))
				hooks.push({
					name: twin.length > 0 ? `${name} (${twin.length + 1})` : name,
					key,
					group,
					identities: own,
				})
			}
		}
	}
	return { hooks, leftOut }
}

export function writeUserHooks(
	hooks: readonly FoundHook[],
	opts: UserConfigWriteOptions,
	outcome: WriteOutcome,
): void {
	for (const hook of hooks) {
		try {
			editUserConfigDocument((doc) => {
				const all = doc.getIn(['hooks'], true)
				if (all !== undefined && !isMap(all))
					throw new Error('hooks in your settings is not a mapping')
				const list = doc.getIn(['hooks', hook.key], true)
				if (list === undefined) doc.setIn(['hooks', hook.key], doc.createNode([hook.group]))
				else if (isSeq(list)) list.add(doc.createNode(hook.group))
				else throw new Error(`hooks.${hook.key} in your settings is not a list`)
			}, opts)
			outcome.done(hook.name)
		} catch (error) {
			outcome.failed(hook.name, error instanceof Error ? error.message : 'it could not be written')
		}
	}
}

export async function writeProjectHooks(
	project: string,
	hooks: readonly FoundHook[],
	namzuHome: string,
	env: NodeJS.ProcessEnv,
	outcome: WriteOutcome,
): Promise<void> {
	if (hooks.length === 0) return
	const failAll = (reason: string) => {
		for (const hook of hooks) outcome.failed(hook.name, reason)
	}
	if (localSettingsTracked(project, { fresh: true })) return failAll(TRACKED_LOCAL_SETTINGS)
	// What a folder held when entry approvals began is not asked about. That moment is set before
	// the write, so what is written now waits for the person's yes like any new hook.
	if (!settingsBaseline(namzuHome, () => readTrustedDirsAtStateRoot(namzuHome), true))
		return failAll('Namzu’s approval record cannot be written, so they would not be asked about')
	const written = updateLocalSettings(project, (document) => {
		if (document.hooks !== undefined && !isMapping(document.hooks))
			return { error: 'hooks in this folder’s local settings is not a mapping' }
		const all = { ...(document.hooks as Record<string, unknown> | undefined) }
		for (const hook of hooks) {
			const list = all[hook.key] ?? []
			if (!Array.isArray(list)) return { error: `hooks.${hook.key} is not a list` }
			all[hook.key] = [...list, hook.group]
		}
		return { document: { ...document, hooks: all } }
	})
	if (written.error !== undefined) return failAll(written.error)
	for (const hook of hooks) outcome.done(hook.name)
	logIgnoreOutcome(await ensureLocalConfigIgnored(project, env))
}

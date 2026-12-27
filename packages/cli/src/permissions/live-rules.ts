import { resolve } from 'node:path'
import { AuthorizationGate, type AuthorizationRule, NOOP_LOGGER } from '@namzu/sdk'

import { readPermissionLayers } from '../config/load.js'
import { isTrusted } from '../integrations/trust/store.js'
import { legacyLocalConfigPath, localSettingsPath } from './local-settings.js'
import {
	type PermissionsConfig,
	compilePermissionLayers,
	permissionTableFile,
	permissionTableSource,
} from './rules.js'

/**
 * Stable predicates captured by running gates. The local layer is replaceable, and so is a user or
 * project file's table once Namzu has changed that file.
 */
export function createLivePermissionRules(options: {
	readonly cwd: string
	readonly layers: readonly PermissionsConfig[]
	readonly browserRules?: readonly AuthorizationRule[]
	/**
	 * Whether the folder is trusted, asked at each reload. Its local files are
	 * read only while it is. Absent: the trusted-folder list decides.
	 */
	readonly trusted?: () => boolean
}) {
	const trusted = options.trusted ?? (() => isTrusted(options.cwd))
	// Both local files are replaceable: the earlier one is read until it moves.
	const localPaths = new Set([
		resolve(localSettingsPath(options.cwd)),
		resolve(legacyLocalConfigPath(options.cwd)),
	])
	const isLocal = (table: PermissionsConfig) => localPaths.has(permissionTableSource(table) ?? '')
	const fixed = options.layers.filter((table) => !isLocal(table))
	const initialLocal = options.layers.filter(isLocal)
	const gate = (rules: readonly AuthorizationRule[]) =>
		new AuthorizationGate(
			{
				enabled: true,
				rules: [...rules],
				allowReadOnlyTools: false,
				denyDangerousPatterns: false,
				logDecisions: false,
			},
			NOOP_LOGGER,
		)
	const browser = gate(options.browserRules ?? [])
	const compile = (
		local: readonly PermissionsConfig[],
		reread: ReadonlySet<string> = new Set(),
	) => {
		const kept = fixed.filter((table) => !reread.has(permissionTableFile(table) ?? ''))
		const compiled = compilePermissionLayers([...kept, ...local], undefined, { cwd: options.cwd })
		if (compiled.diagnostics.length)
			throw new Error(compiled.diagnostics.map((d) => d.message).join('; '))
		return gate(compiled.rules)
	}
	let current = compile(initialLocal)
	// What each file Namzu has changed since launch held when it changed it. A later change to
	// another file must not take up whatever has happened to this one since (a branch switch).
	let accepted = new Map<string, readonly PermissionsConfig[]>()
	const byFile = (tables: readonly PermissionsConfig[]) => {
		const out = new Map<string, PermissionsConfig[]>()
		for (const table of tables) {
			const path = resolve(permissionTableSource(table) ?? '')
			out.set(path, [...(out.get(path) ?? []), table])
		}
		return out
	}
	let held = byFile(initialLocal)
	const evaluate = (call: Parameters<AuthorizationGate['evaluate']>[0]) => {
		const table = current.evaluate(call)
		if (table.matchedRule !== null && table.decision === 'deny') return table
		const site = browser.evaluate(call)
		return site.matchedRule !== null ? site : table
	}
	// Separate verdict predicates preserve deny-before-allow composition in hosts.
	const rules: AuthorizationRule[] = (['deny', 'review', 'allow'] as const).map((decision) => ({
		type: 'predicate',
		description: `live permission ${decision}`,
		decide: (call) => {
			const result = evaluate(call)
			return result.matchedRule !== null && result.decision === decision ? decision : null
		},
		describe: (call) => evaluate(call).reason,
		// An unlisted site the host asks about by default is not a rule anyone wrote.
		...(decision === 'review'
			? {
					defaultAsk: (call: Parameters<typeof evaluate>[0]) => {
						const matched = evaluate(call).matchedRule
						return matched?.type === 'argument_pattern' && matched.fallback === true
					},
				}
			: {}),
	}))
	return {
		rules,
		reload(changed: readonly string[] = []): void {
			// A folder that is not trusted has its local files left unread, as at launch.
			const read = readPermissionLayers({
				cwd: options.cwd,
				...(trusted() ? {} : { includeProject: false }),
			})
			const next = new Map(accepted)
			for (const path of changed.map((each) => resolve(each)))
				next.set(
					path,
					read
						.filter(
							(layer) =>
								layer.source !== 'local-file' &&
								layer.source !== 'managed' &&
								resolve(layer.path) === path,
						)
						.map((layer) => layer.permissions),
				)
			// A local file is read again when it was the one changed; with nothing named, all are.
			const fresh = byFile(
				read.filter((layer) => layer.source === 'local-file').map((layer) => layer.permissions),
			)
			let local = fresh
			if (changed.length > 0 && trusted()) {
				local = new Map(held)
				for (const path of changed.map((each) => resolve(each))) {
					if (!localPaths.has(path)) continue
					const now = fresh.get(path)
					if (now) local.set(path, now)
					else local.delete(path)
				}
			}
			const compiled = compile(
				[...[...next.values()].flat(), ...[...local.values()].flat()],
				new Set(next.keys()),
			)
			// Publish only after every rule validated. Failure retains the previous policy.
			current = compiled
			accepted = next
			held = local
		},
	}
}

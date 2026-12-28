/** Taking over another agent program's setup, as the window and the engine say it. */

export const SETUP_DETECT_METHOD = 'namzu/import/detect'
export const SETUP_APPLY_METHOD = 'namzu/import/apply'

export type SetupSource = 'claude' | 'codex'
export type SetupKind = 'instructions' | 'mcp' | 'hooks' | 'skills' | 'prompts'

export interface SetupLeftOut {
	name: string
	reason: string
}

export interface SetupImportItem {
	id: string
	source: SetupSource
	scope: 'personal' | 'project'
	kind: SetupKind
	/** What would be written, each by its name. */
	names: string[]
	leftOut: SetupLeftOut[]
	/** Where it is written. */
	target: string
	/** The project whose folder holds it; absent for the person's own setup. */
	projectId?: string
	projectName?: string
}

export interface SetupImportChoice {
	id: string
	names: string[]
	projectId?: string
}

export interface SetupImportOutcome {
	imported: { id: string; names: string[]; projectId?: string }[]
	failed: SetupLeftOut[]
}

const KINDS: readonly string[] = ['instructions', 'mcp', 'hooks', 'skills', 'prompts']

const record = (value: unknown): Record<string, unknown> => {
	if (!value || typeof value !== 'object' || Array.isArray(value))
		throw new Error('The engine answered the import request in a form this app does not read.')
	return value as Record<string, unknown>
}
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const words = (value: unknown): string[] =>
	list(value).filter((one): one is string => typeof one === 'string')
const leftOut = (value: unknown): SetupLeftOut[] =>
	list(value).map((one) => {
		const row = record(one)
		return { name: String(row.name ?? ''), reason: String(row.reason ?? '') }
	})

export function readSetupItems(value: unknown): SetupImportItem[] {
	return list(record(value).items).flatMap((one) => {
		const row = record(one)
		if (
			typeof row.id !== 'string' ||
			(row.source !== 'claude' && row.source !== 'codex') ||
			(row.scope !== 'personal' && row.scope !== 'project') ||
			!KINDS.includes(row.kind as string)
		)
			return []
		return [
			{
				id: row.id,
				source: row.source,
				scope: row.scope,
				kind: row.kind as SetupKind,
				names: words(row.names),
				leftOut: leftOut(row.leftOut),
				target: typeof row.target === 'string' ? row.target : '',
			},
		]
	})
}

export function readSetupOutcome(value: unknown): SetupImportOutcome {
	const row = record(value)
	return {
		imported: list(row.imported).map((one) => {
			const done = record(one)
			return { id: String(done.id ?? ''), names: words(done.names) }
		}),
		failed: leftOut(row.failed),
	}
}

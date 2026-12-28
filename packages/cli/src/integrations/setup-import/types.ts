/** What can be taken over from another agent program's setup, and what came of taking it. */

export type SetupSource = 'claude' | 'codex'
export type SetupScope = 'personal' | 'project'
export type SetupKind = 'instructions' | 'mcp' | 'hooks' | 'skills' | 'prompts'

export interface SetupLeftOut {
	readonly name: string
	/** Why, as a sentence a person reads. Never holds the value that was left out. */
	readonly reason: string
}

export interface SetupItem {
	/** `source:scope:kind`, what a choice names. */
	readonly id: string
	readonly source: SetupSource
	readonly scope: SetupScope
	readonly kind: SetupKind
	/** What would be written, each by its name. */
	readonly names: readonly string[]
	/** What is there and is not taken, or not taken whole. */
	readonly leftOut: readonly SetupLeftOut[]
	/** Where it is written, as a person reads it. */
	readonly target: string
}

export interface SetupChoice {
	readonly id: string
	/** The names that were shown; nothing else is written. */
	readonly names: readonly string[]
}

export interface SetupImportResult {
	readonly imported: readonly { readonly id: string; readonly names: readonly string[] }[]
	readonly failed: readonly SetupLeftOut[]
}

/** One item with the way to write it. */
export interface PlannedItem {
	readonly item: SetupItem
	/** Writes the named entries, one by one; a failure of one leaves the others. */
	write(names: ReadonlySet<string>, outcome: WriteOutcome): Promise<void>
}

export interface WriteOutcome {
	done(name: string): void
	failed(name: string, reason: string): void
}

/** The one part of an Electron session spell checking needs. */
export interface SpellSession {
	setSpellCheckerEnabled(enable: boolean): void
}

/**
 * Spell checking is a setting of each session, not of the app: every session is held here, so the
 * saved choice reaches the windows already open and the ones made later.
 */
export class SpellChecking {
	private readonly sessions = new Set<SpellSession>()

	constructor(private readonly enabled: () => boolean) {}

	add(session: SpellSession): void {
		this.sessions.add(session)
		session.setSpellCheckerEnabled(this.enabled())
	}

	/** Called when the choice changes. */
	apply(): void {
		for (const session of this.sessions) session.setSpellCheckerEnabled(this.enabled())
	}
}

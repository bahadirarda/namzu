/** One program the installed app carries, as Settings shows it. */
export interface BundledProgramStatus {
	id: string
	/** The name in plain words: `Command shell`. */
	title: string
	/** What it is for, in one sentence. */
	purpose: string
	/** `ready`: its files are there (read from disk, nothing is started). `unavailable`: they are not; `reason` says why. */
	state: 'ready' | 'unavailable'
	reason?: string
}

/** What Settings shows about the programs the app carries so nothing is installed by hand. */
export interface BundledProgramsStatus {
	programs: BundledProgramStatus[]
}

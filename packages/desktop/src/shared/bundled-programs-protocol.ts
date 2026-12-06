/** One program the installed app carries, as Settings shows it. */
export interface BundledProgramStatus {
	id: string
	/** The name in plain words: `Command shell`. */
	title: string
	/** What it is for, in one sentence. */
	purpose: string
	/**
	 * `ready`: it is there. `preparing`: the app is fetching or checking it now (a program the app
	 * provisions on first need). `unavailable`: it is not there or does not work; `reason` says why.
	 */
	state: 'ready' | 'preparing' | 'unavailable'
	reason?: string
}

/** What Settings shows about the programs the app carries so nothing is installed by hand. */
export interface BundledProgramsStatus {
	programs: BundledProgramStatus[]
}

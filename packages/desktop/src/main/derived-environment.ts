/**
 * Variables Desktop sets in its own process for its own children (the Pal computer's engine and
 * image folder, for one). They describe THIS app: its image folder lies inside this version's
 * folder. A process the app starts to outlive it (the update helper, the launcher, the installer)
 * must not hand them to the next version, which would then keep pointing at this version's files
 * after the release has dropped them. The app records what it set here, and anything that starts
 * the next app starts it without those.
 */
const derived = new Map<string, string>()

/** Remember what Desktop itself put into the environment. */
export function rememberDerivedEnvironment(added: Readonly<Record<string, string>>): void {
	for (const [name, value] of Object.entries(added)) derived.set(name, value)
}

/** Forget everything (tests). */
export function forgetDerivedEnvironment(): void {
	derived.clear()
}

/**
 * `env` without the variables Desktop derived itself, and without the one-shot update marker. A
 * variable a person set, or one Desktop changed since it set it, stays.
 */
export function handOverEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	return Object.fromEntries(
		Object.entries(env).filter(
			([name, value]) => name !== 'NAMZU_UPDATE_RELAUNCH' && derived.get(name) !== value,
		),
	)
}

/**
 * Removes the derived variables from the running process, for a call that replaces it (the
 * installer). Answers the way back, for when that call did not happen.
 */
export function releaseDerivedEnvironment(env: NodeJS.ProcessEnv = process.env): () => void {
	const taken: [string, string][] = []
	for (const [name, value] of derived) {
		if (env[name] !== value) continue
		taken.push([name, value])
		delete env[name]
	}
	return () => {
		for (const [name, value] of taken) env[name] = value
	}
}

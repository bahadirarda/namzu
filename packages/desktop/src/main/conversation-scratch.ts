import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const SCRATCH = /^scratch-\d{4}-\d{2}-\d{2}-[0-9a-f]{6}$/

/**
 * The folder a conversation with no project works in: `<home>/projects/<slug>/<session>/scratch-*`.
 * The slug is the engine's, so the folders under `projects` are looked through for the session's own.
 * Undefined while there is none (a conversation that began before they were made, or not yet started).
 */
export function findConversationScratch(
	namzuHome: string,
	runtimeSessionId: string,
): string | undefined {
	if (!runtimeSessionId || /[\\/]/.test(runtimeSessionId) || runtimeSessionId.startsWith('.'))
		return undefined
	const root = join(namzuHome, 'projects')
	let slugs: string[]
	try {
		slugs = readdirSync(root)
	} catch {
		return undefined
	}
	for (const slug of slugs) {
		try {
			const name = readdirSync(join(root, slug, runtimeSessionId)).find((entry) =>
				SCRATCH.test(entry),
			)
			if (name) return join(root, slug, runtimeSessionId, name)
		} catch {
			// Not this project's conversation.
		}
	}
	return undefined
}

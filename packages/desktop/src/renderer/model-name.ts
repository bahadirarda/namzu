import type { ModelCatalogueView, ProviderView } from '../shared/protocol.js'
import type { ModelChoice } from './model-choice.js'
import { foldSearchText } from './text-fold.js'

type Provider = ProviderView['available'][number]

const folded = (name: string) => foldSearchText(name.trim()).replace(/[_\s]+/g, '-')

/**
 * The model a "/model <name>" line names, or what to say when it names none. The name is a model's
 * id or its label, whole, with or without its service in front; the service in use is asked first.
 */
export async function modelNamed(
	name: string,
	providers: readonly Provider[],
	inUse: string,
	read: (provider: Provider) => Promise<ModelCatalogueView>,
): Promise<{ choice: ModelChoice } | { problem: string }> {
	const asked = folded(name)
	let unread = false
	for (const provider of [...providers].sort(
		(a, b) => Number(b.id === inUse) - Number(a.id === inUse),
	)) {
		const list = await read(provider).catch(() => undefined)
		if (!list) {
			unread = true
			continue
		}
		const row = list.models.find(({ id, label }) =>
			[id, label, `${provider.id}/${id}`].some((known) => folded(known) === asked),
		)
		if (row) return { choice: { provider: provider.id, model: row.id, label: row.label } }
	}
	return {
		problem: unread
			? `“${name}” was not found, and a model list could not be read. Your model is unchanged.`
			: `No model is named “${name}”. Your model is unchanged.`,
	}
}

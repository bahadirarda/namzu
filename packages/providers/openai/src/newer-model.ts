import { lookupContextWindow, resolveModelPricing } from '@namzu/sdk'

const DATE_SUFFIX = /-\d{4}-\d{2}-\d{2}$/

/**
 * Whether the model came out after this build: no price for it, and either no window or a
 * generation from 5.6 on, whose names this build lists one by one, where an older name's window
 * would otherwise be borrowed (`gpt-5.7` is not `gpt-5`). A dated snapshot of a known model is
 * that model.
 */
export function isNewerOpenAIModel(model: string): boolean {
	const id = model.toLowerCase().replace(DATE_SUFFIX, '')
	const named = /^(?:gpt-(\d+)(?:\.(\d+))?|o\d)/.exec(id)
	if (!named || resolveModelPricing('openai', id) !== undefined) return false
	// Whole numbers, not a decimal: 5.10 comes after 5.6.
	const major = Number(named[1] ?? 0)
	const listed = major > 5 || (major === 5 && Number(named[2] ?? 0) >= 6)
	return listed || lookupContextWindow(id) === undefined
}

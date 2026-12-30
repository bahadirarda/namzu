import type { LLMProvider, ReasoningEffort, ThinkingConfig } from '../../../types/provider/index.js'

/** Lowest to highest, the order the effort menus are drawn in. */
const EFFORT_ORDER: readonly ReasoningEffort[] = [
	'none',
	'minimal',
	'low',
	'medium',
	'high',
	'xhigh',
	'max',
	'ultra',
]

function menuOf(
	provider: LLMProvider,
	model: string,
	thinking: ThinkingConfig | undefined,
): readonly ReasoningEffort[] | undefined {
	try {
		return provider.reasoningEffortLevelsFor
			? provider.reasoningEffortLevelsFor(model, thinking)
			: provider.effortLevelsFor?.(model, thinking)
	} catch {
		return undefined
	}
}

/**
 * The effort to send to `model` when the turn was configured for `configured`.
 *
 * A level the model does not offer is rejected by some drivers, so a request
 * moved to a different model (a refusal fallback, a live model pick) carries
 * the nearest level that model supports: the next one down when there is one,
 * otherwise the lowest one above. The menu comes from the provider, never from
 * a copy here. When the level came from the configured model's menu and the
 * provider names none for `model`, no level is sent: a driver may refuse one.
 * A provider that names a menu for neither, or a level the model already
 * offers, leaves the effort exactly as configured.
 */
export function effortForModel(
	provider: LLMProvider,
	model: string,
	effort: ReasoningEffort,
	configured: string,
	thinking?: ThinkingConfig,
): ReasoningEffort | undefined {
	const menu = menuOf(provider, model, thinking)
	if (!menu || menu.length === 0)
		return menuOf(provider, configured, thinking)?.length ? undefined : effort
	if (menu.includes(effort)) return effort
	const rank = (level: ReasoningEffort) => EFFORT_ORDER.indexOf(level)
	const wanted = rank(effort)
	if (wanted < 0) return effort
	const ranked = menu.filter((level) => rank(level) >= 0).sort((a, b) => rank(a) - rank(b))
	const below = ranked.filter((level) => rank(level) < wanted)
	return below[below.length - 1] ?? ranked[0] ?? effort
}

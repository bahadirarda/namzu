/** Bounded UI values. Never interpolate text from a renderer into instructions. */
export const planLanguages = {
	auto: 'Detect automatically',
	tr: 'Türkçe',
	en: 'English',
	ar: 'العربية',
	de: 'Deutsch',
	es: 'Español',
	fr: 'Français',
	it: 'Italiano',
	ja: '日本語',
	ko: '한국어',
	nl: 'Nederlands',
	pt: 'Português',
	ru: 'Русский',
	zh: '中文',
} as const
export type PlanLanguage = keyof typeof planLanguages
export function planLanguage(value: unknown): PlanLanguage {
	return typeof value === 'string' && Object.hasOwn(planLanguages, value)
		? (value as PlanLanguage)
		: 'auto'
}
// Send a fixed language hint, never the device's regional settings or locale strings.
export function preferredLanguage(tags: readonly string[], region = ''): PlanLanguage {
	const primary = tags[0]?.split(/[-_]/u)[0]?.toLowerCase()
	if (
		primary === 'tr' ||
		((!primary || primary === 'en') &&
			(region.toUpperCase() === 'TR' ||
				tags.some((tag) => /^(?:tr(?:[-_]|$)|en[-_]TR$)/iu.test(tag))))
	)
		return 'tr'
	// An English interface alone is a poor predictor of the spoken language.
	if (!primary || primary === 'en') return 'auto'
	return planLanguage(primary)
}

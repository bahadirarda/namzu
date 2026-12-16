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
export function preferredLanguage(tags: readonly string[]): PlanLanguage {
	// Prefer Turkish for Turkish-language users whose macOS interface is in English.
	if (tags.some((tag) => /^tr(?:-|$)/iu.test(tag))) return 'tr'
	return 'auto'
}

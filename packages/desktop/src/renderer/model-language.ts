const english = new Intl.DisplayNames(['en'], { type: 'language' })
export function languageLabel(code: string) {
	if (code === 'auto') return 'Detect automatically'
	try {
		return english.of(code) ?? code
	} catch {
		return code
	}
}

function fold(value: string) {
	return value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/ı/gu, 'i')
}
const names = new Map<string, string>()
function languageTerms(code: string) {
	const previous = names.get(code)
	if (previous) return previous
	const name = languageLabel(code)
	let native = ''
	if (code !== 'auto') {
		try {
			native = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? ''
		} catch {
			/* Unknown language codes remain searchable. */
		}
	}
	const result = fold([code, name, native].join(' '))
	names.set(code, result)
	return result
}

export function matchesModel(
	query: string,
	fields: readonly string[],
	languages: readonly string[] = [],
) {
	const terms = fold(query).trim().split(/\s+/u)
	const index = fold(fields.join(' '))
	return terms.every(
		(term) => index.includes(term) || languages.some((code) => languageTerms(code).includes(term)),
	)
}

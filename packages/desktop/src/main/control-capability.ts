/** Only an isolated capability question is answered here; all work requests use the task path. */
export function isControlCapabilityQuestion(text: string): boolean {
	if (typeof text !== 'string' || text.length > 160 || !text.trim()) return false
	const question = text
		.normalize('NFC')
		.toLocaleLowerCase('tr')
		.replace(/[?!.,…]+$/gu, '')
		.replace(/\s+/gu, ' ')
		.trim()
	const target = '(?:bilgisayar(?:ı|ımı|ini|ını|a|ıma)?|ekran(?:ı|ımı|a|ıma)?)'
	const use =
		'(?:kullanabiliyor|kullanabilir|kullanıyo|görebiliyor|görebilir|erişebiliyor|erişebilir)'
	const questionSuffix = '(?:musun|musn|mısın|misin|müsün|mu|mı|mi|mü)'
	if (new RegExp(`^(?:sen )?${target} ${use} ${questionSuffix}$`, 'u').test(question)) return true
	if (/^(?:bilgisayara|bilgisayarıma|ekrana|ekranıma) erişimin var mı$/u.test(question)) return true
	return /^(?:can|could) you (?:use|control|access|see) (?:my |the )?(?:computer|screen|desktop)\??$/u.test(
		question,
	)
}

export function controlCapabilityReply(
	text: string,
	access: { accessibility: boolean; screenCapture: boolean } | undefined,
): string {
	if (/^\s*(?:can|could)\s+you\b/iu.test(text)) {
		if (!access) return 'I can’t verify computer access permissions right now.'
		if (access.accessibility && access.screenCapture)
			return 'Yes, I can use your computer when you give me a specific task.'
		if (!access.accessibility && !access.screenCapture)
			return 'Computer use needs Accessibility and Screen Recording permissions.'
		return access.accessibility
			? 'Computer use needs Screen Recording permission.'
			: 'Computer use needs Accessibility permission.'
	}
	if (!access) return 'Bilgisayar erişim izinlerini şu anda doğrulayamıyorum.'
	if (access.accessibility && access.screenCapture)
		return 'Evet, belirli bir görev verdiğinde bilgisayarını kullanabilirim.'
	if (!access.accessibility && !access.screenCapture)
		return 'Bilgisayarı kullanmak için Erişilebilirlik ve Ekran Kaydı izinleri gerekiyor.'
	return access.accessibility
		? 'Bilgisayarı kullanmak için Ekran Kaydı izni gerekiyor.'
		: 'Bilgisayarı kullanmak için Erişilebilirlik izni gerekiyor.'
}

/** Check project policy before and after the asynchronous OS permission read. */
export async function resolveControlCapability(
	text: string,
	allowed: () => boolean,
	permissions: () => Promise<{ accessibility: boolean; screenCapture: boolean } | undefined>,
): Promise<string> {
	const english = /^\s*(?:can|could)\s+you\b/iu.test(text)
	const blocked = english
		? 'Computer use is turned off for this project.'
		: 'Bu projede bilgisayar kullanımı kapalı.'
	try {
		if (!allowed()) return blocked
		const access = await permissions()
		return allowed() ? controlCapabilityReply(text, access) : blocked
	} catch {
		return controlCapabilityReply(text, undefined)
	}
}

/** The SDK never delivers text or keys to a terminal. Answer an explicit, single
 * terminal edit here without inspecting any window. Never infer a destination
 * from a previous turn or use a match to authorize an action. */
export function terminalEditReply(text: string): string | undefined {
	if (text.length > 240 || /[\r\n]/u.test(text)) return
	const line = text
		.normalize('NFC')
		.replaceAll('İ', 'i')
		.toLowerCase()
		.replace(/[’‘]/gu, "'")
		.trim()
		.replace(/[.!?]+$/u, '')
		.replace(/\s+/gu, ' ')
		.replace(/^(?:lütfen|please|(?:can|could|would) you(?: please)?) /u, '')
		.replace(/ (?:lütfen|please)$/u, '')
	if (
		/(?:^| )(?:nasıl|neden|niye|ve|sonra|demedim|sakın|how|why|and|then|never|not|don't)(?: |$)/u.test(
			line,
		)
	)
		return
	if (
		/^(?:terminal'?(?:e|de|deki)|terminal (?:penceresine|oturumuna|(?:penceresi|oturumu)nda(?:ki)?)) [^.!?;]+ (?:yaz|ekle|yapıştır|sil|yazar mısın|yazabilir misin|siler misin|silebilir misin)$/u.test(
			line,
		)
	)
		return 'Terminal’e tıklayabilirim. Namzu burada metin yazmaya veya tuş göndermeye izin vermiyor.'
	if (
		/^(?:type|paste|insert|delete|erase|press) [^.!?;]+ (?:in|into|from) (?:the )?terminal(?: window)?$/u.test(
			line,
		)
	)
		return 'I can click in Terminal. Namzu does not send text or keystrokes there.'
}

/** Only an isolated capability question is answered here. */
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

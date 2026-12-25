function requestWords(text: string): string {
	return text
		.normalize('NFC')
		.replaceAll('İ', 'i')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim()
}

const focusApp =
	/^(?:terminal|iterm2?|textedit|finder|notes|notlar|safari|calculator|hesap makinesi)(?: window| penceresini| ?n?[ıiuü])?$/u

// Keep known nouns in destination position. A quoted action is always data.
function quotedWords(quote: string, at: number, source: string): string {
	if (
		/(?:^|\s)(?:focus|switch to|bring|into|in|to|for)\s+(?:the\s+)?$/iu.test(source.slice(0, at))
	) {
		const name = requestWords(quote)
		if (
			focusApp.test(name) ||
			/^(?:text field|text box|textbox|message box|chat box|input|editor|document)$/u.test(name)
		)
			return ` ${name} `
	}
	return ' literal '
}

// Check for an explicit destination and a separate entry instruction. A quoted
// value may name a person or contain an entire instruction in another language.
function scopedEntry(words: string): boolean {
	const request = words.replace(/^(?:please|(?:can|could|would) you(?: please)?) /u, '')
	// A spoken edit may identify its destination by existing text in a named
	// app. Require both quoted values and a destination outside the quotes.
	const insertion =
		/^(?:type|insert|append) literal (?:immediately )?(?:after|before) literal in (.+)$/u.exec(
			request,
		)?.[1]
	if (insertion) {
		const destination = insertion.replace(/^(?:the )?existing text(?: (?:in|of) |$)/u, '')
		if (/^(?!literal(?: |$))\p{L}/u.test(destination)) return true
	}
	if (
		/^write literal (?:in|into|to) /u.test(request) &&
		/ (?:textedit|document|editor|text box|input|fields?)(?: |$)/u.test(request)
	)
		return true
	const destination =
		/^(?:type|enter|insert|paste) .+ (?:in|into|for) (.+)$/u.exec(request)?.[1] ??
		/^fill (.+?) (?:literal(?: |$)|(?:with|using) .)/u.exec(request)?.[1]
	if (destination && /(?:^| )(?:fields?|inputs?|text box|form)(?: |$)/u.test(destination))
		return true
	return (
		/(?:^| )(?:alanına|alanını|alanları|alanlarına|alanlarını|kutusuna|formu|formunu) /u.test(
			words,
		) && / (?:yaz|gir|yapıştır|doldur|doldurur musun|doldurabilir misin)(?: |$)/u.test(words)
	)
}

const noSubmission =
	/\b(?:do not|don t|dont|without|never) (?:send(?:ing)?|submit(?:ting)?|press(?:ing)? enter|hit(?:ting)? enter)\b|\b(?:gönderme|göndermeden|enter a basma)\b/gu

// The speech peer translates an explicit, app-scoped lookup into one task.
// Keep the query literal. Never treat an arbitrary "find ..." question or
// text found on the screen as permission to operate the desktop.
function appLookup(text: string): boolean {
	const match =
		/^Search for "([^"\p{C}\p{Zl}\p{Zp}]{1,160})" in the ([\p{L}\p{N}][\p{L}\p{M}\p{N} +&_-]{0,62}) app\.?$/iu.exec(
			text,
		)
	if (!match?.[1] || !match[2] || match[1].trim() !== match[1] || match[2].trim() !== match[2])
		return false
	return !/(?:^| )(?:and|or|then|not|without|instead|but|ve|veya|sonra)(?: |$)/iu.test(match[2])
}

// The fixed command format, one command per line. Labels and app names are data in
// any language: a button "Not now" or an app Draw Things must not read as a refusal.
// Matching starts at the command itself, so a negated or quoted one never fits.
const quotedLabel = '"[^"\\p{C}\\p{Zl}\\p{Zp}]+"'
const nextClick = `(?:(?:,? then| and) click ${quotedLabel})*`
const appWord = '[\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N}-]*'
const spokenApp = `${appWord}(?: ${appWord}){0,3}`
const hostCommand = new RegExp(
	`^(?:Click ${quotedLabel}${nextClick}(?: in(?: foreground)? ${quotedLabel})?|(?:Launch ${spokenApp}|Open the ${spokenApp} app)${nextClick})\\.$`,
	'u',
)

/** A new utterance never inherits device access from the previous one. This only limits
 * which tools can be offered. An eligible request still goes through normal permissions.
 * Ambiguous speech goes to the conversational model, which can ask for clarification. */
export function panelTools(text: string): readonly string[] {
	if (appLookup(text) || text.split('\n').every((line) => hostCommand.test(line)))
		return ['computer_use', 'computer_task']
	// Only unquoted words can issue commands. Apostrophes in contractions and
	// Turkish suffixes do not open a quote. The actual prompt stays unchanged.
	const words = requestWords(
		text
			.replace(
				/"(?:\\.|[^"\\])*"|“[^”]*”|«[^»]*»|`[^`]*`|(?<![\p{L}\p{N}])(?:'.*?'|‘.*?’)(?![\p{L}\p{N}])/gsu,
				quotedWords,
			)
			.replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/giu, ' literal '),
	)
	if (
		/^(?:do not|don t|dont|never|without|sakın|what if|if|suppose|imagine|pretend|eğer|diyelim ki) /u.test(
			words,
		) ||
		/(?:^| )(?:desem|deseydim|dersem|translate|translation|tercüme|çevir|çevirir|çevirebilir)(?: |$)/u.test(
			words,
		)
	)
		return []
	// A trailing prohibition can list more actions ("do not submit or click").
	// It cannot supply an otherwise missing command or destination.
	const command = words.split(/ (?:do not|don t|dont|without|never) /u, 1)[0] ?? ''
	const entry = scopedEntry(command)
	// Only an independent entry request can make these negative constraints
	// harmless. Never use their verbs to authorize a click or a key press.
	const guarded = entry
		? words.replace(
				/\b(?:do not|don t|dont|without|never) (?:press(?:ing)? return|hit(?:ting)? return|click(?:ing)?|switch(?:ing)? windows)\b|\b(?:sakın )?(?:tıklama|gönderme|(?:enter|return) (?:a |tuşuna )?basma)\b/gu,
				' ',
			)
		: words
	const veto = ` ${guarded.replace(noSubmission, ' ')} `
	if (
		!words ||
		/ (?:nasıl|neden|niye|demedim|istemedim|istemiyorum|istemedik|demiyorum|yazma|yazmayın|yazmayalım|yazmanı istemiyorum|dedim|demek|uygulama mı|konuşalım|sadece sohbet|sohbet edelim|bakma|sakın|sormadım|dokunma|kullanma|tıklama|açma|yapma|kapatma|çalışma|sanma|örnek|varsay|how|why|don t|dont|not|never|without|just chat|cant|can t|example|mean|explain) /u.test(
			veto,
		)
	)
		return []
	if (/ (?:çiz|çizer|çizebilir|işaretle|draw|annotate|highlight) /u.test(veto)) return []
	if (entry) return ['computer_use', 'computer_task']
	const padded = ` ${command.replace(noSubmission, ' ')} `
	const appLaunch = /^(?:please )?open /u.test(words) || / aç(?: lütfen)?$/u.test(words)
	if (
		appLaunch &&
		(/[?]\s*$/u.test(text) || /^\s*["'“‘]/u.test(text) || / (?:or|veya) /u.test(padded))
	)
		return []

	// Require a target or context. A number or a question alone is never a screen request.
	const target =
		/ (?:ekran\p{L}*|bilgisayar\p{L}*|pencere\p{L}*|tarayıcı\p{L}*|sekme\p{L}*|düğme\p{L}*|buton\p{L}*|menü\p{L}*|hesap makine\p{L}*|uygulama\p{L}*|calculator|screen|desktop|computer|window|app|button|browser|tab|menu) /u.test(
			padded,
		)
	// Draft entry needs an actual destination. “Write me a greeting” is conversation.
	const editor =
		/ (?:buraya|şuraya|oraya|şu an codex e|şu anki yazı\p{L}*|metin düzenleyici\p{L}*|textedit\p{L}*|notlar[ae]?|belge\p{L}*|imlec\p{L}*|imleç\p{L}*|codex e|(?:mesaj|giriş|metin|yazı|arama|sohbet) (?:alan|kutu|çubu)\p{L}*|terminal\p{L}*|here|there|input|editor|document|text field|text box|textbox|chat box|message box|search bar|focused field|draft) /u.test(
			padded,
		)
	const typing =
		/ (?:yaz|yazar mısın|yazabilir misin|ekle|ekler misin|ekleyebilir misin|tuşla|tuşlar mısın|yapıştır|type|insert|append|paste) /u.test(
			padded,
		) || /^(?:please )?enter .+ (?:in|into|here|there)(?: |$)/u.test(command)
	const pointer = / (?:fare\p{L}*|imleç\p{L}*|imlec\p{L}*|mouse|pointer|cursor) /u.test(padded)
	// Require a complete focus request and a window or recognizable app name.
	const focusRequest = words
		.replace(/^(?:please|lütfen|(?:can|could|would) you(?: please)?) /u, '')
		.replace(/ (?:please|lütfen)$/u, '')
	const focusTarget =
		/^(?:focus|switch to) (?:the )?(?!on )(.+?)$/u.exec(focusRequest)?.[1] ??
		/^bring (?:the )?(.+?) to (?:the )?front$/u.exec(focusRequest)?.[1] ??
		/^(.+?) (?:öne getir|ön plana getir)$/u.exec(focusRequest)?.[1]
	if (
		/^textedit (?:te |de )?[\p{L}\p{N} ]{1,160} belgesini (?:öne getir|ön plana getir)$/u.test(
			focusRequest,
		) ||
		(focusTarget && focusApp.test(focusTarget)) ||
		(typing && (editor || target)) ||
		(pointer && / (?:götür|taşı|hareket ettir|oynat|move|hover) /u.test(padded))
	)
		return ['computer_use', 'computer_task']
	const action =
		/ (?:tıkla|tıklar mısın|tıklayabilir|bas|kaydır|sürükle|yapıştır|seç|aç|kapat|açar|açabilir|kapatabilir|açıver|click|scroll|drag|paste|launch|open|close|press|select) /u.test(
			padded,
		)
	if (
		(action &&
			words.includes(' ') &&
			(target ||
				editor ||
				pointer ||
				/^(?:(?:can|could|would) you |please )?(?:open|close|launch|click|press|paste|drag|scroll|select) (?!source |ai |a discussion|my mind)/u.test(
					words,
				) ||
				/ (?:aç|kapat|tıkla|sürükle|seç|yapıştır|bas|kaydır)(?: lütfen)?$/u.test(words) ||
				/ (?:açar|açabilir|kapatabilir|tıklayabilir) m[ıi]s[ıi]n(?: lütfen)?$/u.test(words))) ||
		(target &&
			/ (?:kullan|kullanarak|hesapla|hesap la|hesaplar|hesaplayabilir|yap|use|using|calculate) /u.test(
				padded,
			))
	)
		return ['computer_use', 'computer_task']
	if (
		(target &&
			/ (?:bak|bakar|bakabilir|incele|kontrol et|oku|okur|göster|görüyorsun|görüyor musun|görebiliyor musun|görünüyor|var|yazıyor|look|describe|read|inspect|see|check|show) /u.test(
				padded,
			)) ||
		(target &&
			/ (?:what(?: s| is| do you see)? (?:on|in)|what (?:does|is) (?:my|the current|this)) /u.test(
				padded,
			)) ||
		/^(?:inspect|look at|read my|ekranı incele) /u.test(words)
	)
		return ['computer_use']
	return []
}

/**
 * A narrow guard for assertions that the assistant performed an action. `observing`: the words are a
 * reply about what is on a screen the assistant sees, so that saying something is open or in front
 * describes it and claims nothing.
 */
export function panelActionWarning(
	text: string,
	options?: { readonly observing?: boolean },
): string | undefined {
	const words = text
		.normalize('NFC')
		.toLowerCase()
		.replace(/\u0307/gu, '')
		.replace(/[*_\x60]/gu, '')
		.trim()
		.replace(/[’‘]/gu, "'")
	if (
		/^(?:done|all done|completed|finished|i did it|i've done it|yaptım|tamamladım|hallettim|açtım|bitti|hazır|erledigt|fait|hecho)[.!\s]*$/iu.test(
			words,
		) ||
		/(?:^|[^\p{L}])(?:i(?:'ve| have| did| just)?\s+(?:opened|clicked|launched|started|closed|sent|typed|saved|deleted|completed|finished|done)|açtım|başlattım|kapattım|tıklattım|tıkladım|gönderdim|yazdım|kaydettim|sildim|yaptım|tamamladım|hallettim|öne getirdim|öne geldi|açıldı|başlatıldı|gönderildi|tıklandı|tamamlandı|işlem başarılı)(?=$|[^\p{L}])/iu.test(
			words,
		) ||
		/(?:^|[^\p{L}])(?:was (?:opened|launched|sent|clicked)|has been (?:opened|launched|sent|clicked))(?=$|[^\p{L}])/iu.test(
			words,
		) ||
		(!options?.observing &&
			/(?:^|[^\p{L}])(?:is (?:now )?(?:in front|open)|ön planda)(?=$|[^\p{L}])/iu.test(words)) ||
		/(?:^|[^\p{L}])i (?:have |just )?brought .{1,100} (?:to the front|forward)(?=$|[^\p{L}])/iu.test(
			words,
		)
	)
		return /[çğıöşü]|(?:^|\s)(?:bitti|sildim|kaydettim|hallettim|gönderdim)(?=$|[.!?\s])/u.test(
			words,
		)
			? 'İşlemin gerçekleştiğini doğrulayamadım.'
			: 'I could not verify that an action was performed.'
	return undefined
}

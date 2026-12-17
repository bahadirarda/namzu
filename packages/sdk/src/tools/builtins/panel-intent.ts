/** A new utterance never inherits device access from the previous one. This only limits
 * which tools can be offered. An eligible request still goes through normal permissions.
 * Ambiguous speech goes to the conversational model, which can ask for clarification. */
export function panelTools(text: string): readonly string[] {
	const words = text
		.normalize('NFC')
		.replaceAll('İ', 'i')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim()
	// A constraint on submitting a draft does not negate the request to type it.
	const bounded = words.replace(
		/\b(?:do not|don t|dont|without|never) (?:send(?:ing)?|submit(?:ting)?|press(?:ing)? enter|hit(?:ting)? enter)\b|\b(?:gönderme|göndermeden|enter a basma)\b/gu,
		' ',
	)
	const padded = ` ${bounded} `
	if (
		!words ||
		/ (?:nasıl|neden|niye|demedim|istemedim|istemiyorum|istemedik|demiyorum|yazma|yazmayın|yazmayalım|yazmanı istemiyorum|dedim|demek|uygulama mı|konuşalım|sadece sohbet|sohbet edelim|bakma|sakın|sormadım|dokunma|kullanma|tıklama|açma|yapma|kapatma|çalışma|sanma|örnek|varsay|how|why|don t|dont|not|never|without|just chat|cant|can t|example|mean|explain) /u.test(
			padded,
		)
	)
		return []
	if (/ (?:çiz|çizer|çizebilir|işaretle|draw|annotate|highlight) /u.test(padded)) return []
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
		/ (?:yaz|yazar mısın|yazabilir misin|ekle|ekler misin|ekleyebilir misin|tuşla|tuşlar mısın|yapıştır|type|enter|insert|append|paste) /u.test(
			padded,
		)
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
		(focusTarget &&
			/^(?:terminal|iterm2?|textedit|finder|notes|notlar|safari|calculator|hesap makinesi)(?: window| penceresini| ?n?[ıiuü])?$/u.test(
				focusTarget,
			)) ||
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

/** A narrow guard for assertions that the assistant performed an action. */
export function panelActionWarning(text: string): string | undefined {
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
		/(?:^|[^\p{L}])(?:i(?:'ve| have| did| just)?\s+(?:opened|clicked|launched|started|closed|sent|typed|saved|deleted|completed|finished|done)|açtım|başlattım|kapattım|tıklattım|tıkladım|gönderdim|yazdım|kaydettim|sildim|yaptım|tamamladım|hallettim|öne getirdim|öne geldi|ön planda|açıldı|başlatıldı|gönderildi|tıklandı|tamamlandı|işlem başarılı)(?=$|[^\p{L}])/iu.test(
			words,
		) ||
		/(?:^|[^\p{L}])(?:is (?:now )?(?:in front|open)|was (?:opened|launched|sent|clicked)|has been (?:opened|launched|sent|clicked))(?=$|[^\p{L}])/iu.test(
			words,
		) ||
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

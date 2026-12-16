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
	const padded = ` ${words} `
	if (
		!words ||
		/ (?:nasıl|neden|niye|demedim|istemedim|istemiyorum|istemedik|demiyorum|dedim|demek|uygulama mı|konuşalım|sohbet|bakma|sormadım|dokunma|kullanma|tıklama|açma|yapma|kapatma|çalışma|sanma|örnek|varsay|how|why|don t|dont|not|never|without|chat|cant|can t|example|mean|explain) /u.test(
			padded,
		)
	)
		return []
	if (/ (?:çiz|çizer|çizebilir|işaretle|draw|annotate|highlight) /u.test(padded)) return []
	// Require a target or context. A number or a question alone is never a screen request.
	const target =
		/ (?:ekran\p{L}*|bilgisayar\p{L}*|pencere\p{L}*|tarayıcı\p{L}*|sekme\p{L}*|düğme\p{L}*|buton\p{L}*|menü\p{L}*|hesap makine\p{L}*|uygulama\p{L}*|calculator|screen|desktop|computer|window|app|button|browser|tab|menu) /u.test(
			padded,
		)
	const action =
		/ (?:tıkla|tıklayabilir|bas|kaydır|sürükle|yapıştır|seç|aç|kapat|açar|açabilir|kapatabilir|açıver|click|scroll|drag|paste|launch|open|close|press|select) /u.test(
			padded,
		)
	if (
		(action &&
			words.includes(' ') &&
			(target ||
				/^(?:(?:can|could|would) you |please )?(?:open|close|launch|click|press|paste|drag|scroll|select) (?!source |ai |a discussion|my mind)/u.test(
					words,
				) ||
				/ (?:aç|kapat|tıkla|sürükle|seç|yapıştır|bas|kaydır)(?: lütfen)?$/u.test(words) ||
				/ (?:açar|açabilir|kapatabilir|tıklayabilir) misin/u.test(words))) ||
		(target &&
			/ (?:kullan|kullanarak|hesapla|hesap la|hesaplar|hesaplayabilir|yaz|yap|use|using|calculate|type|enter) /u.test(
				padded,
			))
	)
		return ['computer_use', 'computer_task']
	if (
		(target &&
			/ (?:bak|bakar|bakabilir|incele|kontrol et|oku|okur|göster|görüyorsun|görünüyor|var|yazıyor|look|describe|read|inspect|see|what|check|show) /u.test(
				padded,
			)) ||
		/^(?:inspect|look at|read my|ekranı incele) /u.test(words)
	)
		return ['computer_use']
	return []
}

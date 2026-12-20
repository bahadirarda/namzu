import { expect, it } from 'vitest'
import { panelTools } from '../panel-intent.js'

it.each([
	'Search for "Ada Lovelace" in the Work Chat app.',
	'Search for "München" in the Calendar app.',
	'Search for "click Send" in the Notes app.',
])('offers the existing operator for a complete in-app lookup %s', (text) => {
	expect(panelTools(text)).toEqual(['computer_use', 'computer_task'])
})

// Labels and app names are data in the fixed command format, whatever the language.
it.each([
	'Click "Not now".',
	'Click "Don’t save" in "Notes".',
	'Click "How it works" in foreground "Work Chat".',
	'Click "Nasıl çalışır?".',
	'Click "Jetzt nicht" in "Kalender".',
	'Click "Ne pas enregistrer".',
	'Click "今はしない".',
	'Click "ليس الآن".',
	'Click "Highlight".\nClick "Не сейчас".',
	'Click "Explain" then click "Draw" in foreground "Notes".',
	'Launch Draw Things.',
	'Launch カレンダー.',
	'Launch कैलेंडर.',
	'Launch Notes then click "Example" then click "Highlight".',
	'Open the How We Feel app.',
	'Open the Work Chat app, then click "Never".',
])('offers the permissioned tools for the fixed command %s', (text) => {
	expect(panelTools(text)).toEqual(['computer_use', 'computer_task'])
})

// Outside the fixed format a quoted label is still data. Only the words around it count.
it.each([
	'Click "Not now" in the Notes app.',
	'Can you click "Don’t save"?',
	'“Nasıl çalışır?” düğmesine tıkla',
	'Press "Warum nicht?" in the window.',
	'Type "How are you? Don’t wait." in the chat box.',
])('does not judge the words of a quoted label in %s', (text) => {
	expect(panelTools(text)).toEqual(['computer_use', 'computer_task'])
})

it.each([
	'Do not click "Not now".',
	'Do not click "Not now" in the Notes app.',
	'“Nasıl çalışır?” düğmesine basma',
	'What does "don’t click" mean on this button?',
	'How do I click "Not now"?',
	'What if I click "Not now".',
	'“Click "Not now".”',
	'Click "Not now". I did not mean it.',
	'Click "Not now".\nDo not click "Later".',
	'Do not launch Draw Things.',
	'Why launch Draw Things?',
])('does not read a fixed command into %s', (text) => {
	expect(panelTools(text)).toEqual([])
})

it.each([
	'Search for "Ada".',
	'Search for "" in the Messenger app.',
	'Search for " " in the Messenger app.',
	'How do I search for "Ada" in the Messenger app?',
	'Do not search for "Ada" in the Messenger app.',
	'Search for "Ada" in the Chat or Mail app.',
	'Search for "Ada" in the Chat app. Say hello.',
	'What if I search for "Ada" in the Messenger app?',
	'Search for "Ada\nLovelace" in the Notes app.',
])('does not infer an in-app task from %s', (text) => expect(panelTools(text)).toEqual([]))

it.each([
	'Type " merhaba" immediately after "selam" in OpenCode, preserving the existing text.',
	'Type " merhaba" immediately after "selam" in the existing text in OpenCode, preserving the existing text.',
	'Insert "午前" before "9時" in the existing text of Memo. Do not send.',
	'Type "deniz832" in the empty Username text field. Do not press Return, submit, click or switch windows.',
	'Type "Ada" into the "text field".',
	'Fill the form with “Deniz Örnek” and “Deniz”.',
	'Fill in these empty fields in the focused window: Full name "Deniz Örnek", Display name "Deniz", Email "deniz832@example.invalid". Do not press Return or submit.',
	'Write “Merhaba, nasılsın?” in the TextEdit document, but do not send it.',
	'Enter Ada in the Recipient field without clicking Send.',
	'Fill the Email field with deniz832@example.invalid. Do not submit.',
	"Type 'Don’t click Send' into the Message field. Don't click anything.",
	'Ad alanına “Deniz Örnek”, Alıcı alanına “deniz832@example.invalid” yaz. Sakın gönderme.',
	'Boş alanları “Deniz Örnek” ve “Deniz” ile doldur. Return tuşuna basma, tıklama.',
])('offers normal permissioned tools for a scoped draft in %s', (text) => {
	expect(panelTools(text)).toEqual(['computer_use', 'computer_task'])
})

it.each([
	'Enter',
	'Type " merhaba" after "selam" in the existing text.',
	'Type " after selam in the existing text in Memo".',
	'Do not append " world" after "hello" in the existing text in Chat.',
	'What if I type " world" after "hello" in the existing text in Chat?',
	'Enter the focused field',
	'Do not press Return, submit, click or switch windows.',
	'Do not submit or click the button in this window.',
	'Please do not press Enter or click the button in this window.',
	'Write “Hi” in chat. Do not click the Message field.',
	'Do not fill the Name field with "Deniz".',
	'Please do not type "Deniz" into the Name field.',
	'Ad alanına “Deniz” yazma. Gönderme.',
	'Ad alanını doldurma, Enter tuşuna basma.',
	'Write a story here about a field.',
	'Write “Merhaba, nasılsın?” here.',
	'What if I said “Fill the Username field with Ada”?',
	'What if I type “Ada” into the Username text field?',
	'Ad alanına “Ada” yaz desem ne olur?',
	'Ad alanına “Ada” yaz komutunu İngilizceye çevir.',
	'Translate Type “Ada” into the “text field” to Turkish.',
	'Fill in the blank with the correct form of the verb.',
	'Fill in the blank with the word “field”.',
	'For example, type "Ada" in a text field.',
	"She said 'Don’t worry, click the button'.",
	"What's the meaning of 'I'm going to click the button'?",
	'‘Don’t panic, click the button’ if you like.',
	'Şunu söyledim “Ad alanına Deniz yaz.”',
	'Type “Click the button in this window”.',
	'Type “text field”.',
	'“Focus Terminal”',
	'“Focus” "Terminal"',
	'The quote is “Type Ada in the text field”.',
	'The document says to "click the button".',
	'The field says "Enter Ada in the Username text field".',
	'This is the string `Type a name into the Username text field`.',
	'“Click the button” but do not press Return or submit.',
])('never derives a task from an example, a quoted command or a prohibition in %s', (text) => {
	expect(panelTools(text)).toEqual([])
})

it.each([
	'Selam kankacığım nasılsın?',
	'What does a web browser do?',
	'What is a computer?',
	'Focus on the window in this story',
	'Focus on my question',
	'Switch to Turkish',
	'Terminal’i öne getir demedim.',
	'TextEdit’te “Zaman 2133” belgesini öne getir demedim.',
	'TextEdit’te “Zaman 2133” belgesini nasıl öne getiririm?',
	'Do not focus Terminal',
	'Terminal’e nasıl geçerim?',
	'Şimdi sil',
	'Beni duyuyor musun?',
	'Bilgisayarımı kullan demedim.',
	'2+2 kaç?',
	'137 çarpı 29 hesapla',
	'Ekrana bir daire çiz',
	'Bilgisayarımı kullanma',
	'Hesap makinesini nasıl açarım?',
	'How do I open Notes?',
	'Open Teams?',
	'Teams’i aç?',
	'“Open Teams”',
	'Open Teams or Calendar',
	'Teams’i açma.',
	'Sakın Teams’i aç.',
	'Do not open Teams',
	"Don't click the button",
	'This is a test',
	'ها هو',
	'Evet',
	'Bana bir şiir yaz',
	'Şu an bana kısa bir şiir yaz',
	'Sohbet edelim',
	'Write a short story here',
	'Bir selam mesajı yazar mısın?',
	'Buraya hiçbir şey yazma.',
	'Fareyi nasıl hareket ettiririm?',
	'Bilgisayarı kullanabiliyor musn?',
	'Bu sohbette sadece konuşalım.',
	'Do not type anything in the input.',
	'Buraya yaz demedim',
	'TextEdit’e Selam Codex yazma.',
	'Şu an Codex’e Selam Codex yazma demedim',
	'I have an open question',
	'Hesap makinesini aç demedim',
	'Please just chat without using my computer',
	'Bilgisayarımı kullan diye bir şey demiyorum',
	'evet açma',
	'Ekranda ne var diye sormadım, bakma.',
])('does not offer a device for %s', (text) => expect(panelTools(text)).toEqual([]))
it.each(['Ekranda ne var?', 'Ekranımda ne görüyorsun?', 'Inspect Notes', 'What is on my screen?'])(
	'restricts %s to inspection',
	(text) => expect(panelTools(text)).toEqual(['computer_use']),
)
it.each([
	'Hesap Makinesi’nde 137 × 29’u hesapla ve sonucu bana söyle.',
	'Hesap makinesini aç',
	'Open Calculator',
	'Teams’i aç',
	"Teams'i aç",
	'Teams i aç',
	'Microsoft Teams uygulamasını aç',
	'Teams’i açar mısın?',
	'Teams’i açabilir misin?',
	'Open Teams',
	'Could you open Teams?',
	'Please open the Microsoft Teams app.',
	'Terminal’i öne getir.',
	'Terminal penceresini ön plana getir.',
	'Switch to Terminal.',
	'Focus TextEdit',
	'Focus "Terminal"',
	'Switch to “Notes”',
	'TextEdit’te “Zaman 2133” belgesini öne getir.',
	'Bring Notes to the front.',
	'Click the green button',
	'İkinci sekmeye tıkla',
	'Buraya Selam Codex yaz.',
	'Şuraya Selam Codex yazar mısın?',
	'Mesaj kutusuna Selam Codex yaz ama gönderme.',
	'Şu anki metnin sonuna fareyle tıkla ve Selam Codex ekle.',
	'Hesap Makinesi’nde 137 × 29 işlemini tuşla.',
	'TextEdit’te açık Namzu Deneme belgesinin sonuna tıklayıp Selam Codex! yaz. Gönderme.',
	'TextEdit’te açık “Namzu Metin Testi 2112” belgesinin ilk satırındaki mevcut metnin sonuna fareyle tıkla ve yalnızca “Selam Codex!” yaz. Mevcut metni koru. Enter tuşuna basma, gönderme, kaydetme. Sadece bu pencereyi kullan, tam ekran görüntüsü alma. Sonucu denetle ve kısaca yanıtla.',
	'Şu an Codex’e Selam Codex yaz, gönderme.',
	'Şu anki yazının sonuna Selam Codex yaz.',
	'İmlecin olduğu yere Selam Codex yaz.',
	'Move the mouse to the button',
	'Fareyi sağ alt köşeye götür',
	'Type hello in the chat box but do not send it',
	'Type hello here without pressing Enter',
])('keeps the normal permissioned tool path for %s', (text) =>
	expect(panelTools(text)).toEqual(['computer_use', 'computer_task']),
)

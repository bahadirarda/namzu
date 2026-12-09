/**
 * A command's description, put in the tense of the moment. The model writes it as an order
 * ("Run the tests"); the row says "Running the tests" while it runs and "Ran the tests" once it
 * has. Only a first word on the list below is changed: any other word may be a noun or a verb we
 * cannot tell apart, so a description that starts with one stays as written. A Turkish
 * description (its verb is last, in the stem form) is treated the same way with a short list.
 */

export type CommandTense = 'running' | 'done' | 'infinitive'

/** A title and the span of its verb (`end` exclusive), or `null` when no word in it is known to be one. */
export interface CommandTitle {
	text: string
	verb: { start: number; end: number } | null
}

// Past forms that are not "stem + ed".
const IRREGULAR_PAST: Record<string, string> = {
	run: 'ran',
	find: 'found',
	write: 'wrote',
	make: 'made',
	build: 'built',
	get: 'got',
	send: 'sent',
	keep: 'kept',
	take: 'took',
	begin: 'began',
	set: 'set',
	put: 'put',
	cut: 'cut',
	split: 'split',
	read: 'read',
	undo: 'undid',
	do: 'did',
}

// Stems whose last consonant doubles before -ing and -ed (and a few that end in -e or -y).
const DOUBLING = new Set([
	'run',
	'get',
	'set',
	'put',
	'cut',
	'split',
	'stop',
	'plan',
	'drop',
	'map',
	'ship',
	'skip',
	'strip',
	'trim',
	'zip',
	'scan',
	'pin',
	'log',
	'commit',
	'submit',
	'wrap',
	'plug',
	'tap',
	'format',
	'debug',
	'tag',
	'sum',
])

// Verbs that read as plain verbs at the start of a description. A word that is as often a noun
// (plan, patch, build as a noun, state, log ...) is left out on purpose.
const VERBS = new Set(
	(
		'add analyze apply archive ask audit back benchmark build bundle cancel change check clean clear clone close collect ' +
		'commit compare compile compress configure confirm connect convert copy count create cut debug decompress delete ' +
		'deploy detect diff disable discard download dump edit enable estimate evaluate examine execute export extract ' +
		'fetch filter find fix format generate get inspect install kill launch list load locate lint make measure merge ' +
		'migrate move open pack parse pin ping print probe pull push put query read reindex reload remove rename reset resolve restart ' +
		'restore retry revert run save scan search send set show sort split start stop strip submit sum switch sync tag ' +
		'test trim uninstall unpack unzip update upgrade upload validate verify view watch write zip'
	).split(' '),
)

// Words that are as often a noun: after "and" they are a verb only when a determiner follows
// ("list the packages"), never in "source and test files".
const AMBIGUOUS = new Set(
	(
		'archive audit back benchmark bundle change check clone count debug deploy diff dump estimate export filter format ' +
		'lint list load merge pack ping print probe pull push query save search set sort start stop sum switch sync tag test ' +
		'update view watch'
	).split(' '),
)
const DETERMINERS = new Set(
	'the a an its their this that these those all any each every my your it them'.split(' '),
)

// What follows a verb after "and" when it starts a new sentence ("... and tests fail").
// A noun that follows a word that is as often a noun ("test results", "build output").
const NOUN_AFTER = new Set(
	'result results summary output coverage report reports status log logs'.split(' '),
)

const CLAUSE_WORDS = new Set([
	'is',
	'are',
	'was',
	'were',
	'pass',
	'passes',
	'fail',
	'fails',
	'if',
	'when',
	'that',
	'whether',
	'to',
	'it',
	'they',
])

const VOWELS = 'aeiou'

function ing(verb: string): string {
	if (DOUBLING.has(verb) && !VOWELS.includes(verb.at(-1) ?? '') && verb.length <= 6)
		return `${verb}${verb.at(-1)}ing`
	if (verb.endsWith('ie')) return `${verb.slice(0, -2)}ying`
	if (verb.endsWith('e') && !verb.endsWith('ee')) return `${verb.slice(0, -1)}ing`
	return `${verb}ing`
}

function past(verb: string): string {
	const irregular = IRREGULAR_PAST[verb]
	if (irregular) return irregular
	if (DOUBLING.has(verb) && !VOWELS.includes(verb.at(-1) ?? '') && verb.length <= 6)
		return `${verb}${verb.at(-1)}ed`
	if (verb.endsWith('e')) return `${verb}d`
	if (/[^aeiou]y$/u.test(verb)) return `${verb.slice(0, -1)}ied`
	return `${verb}ed`
}

function inflectWord(word: string, tense: CommandTense): string {
	if (tense === 'infinitive') return word
	const lower = word.toLowerCase()
	const form = tense === 'running' ? ing(lower) : past(lower)
	return word[0] === word[0]?.toUpperCase() && word[0] !== word[0]?.toLowerCase()
		? `${form[0]?.toUpperCase()}${form.slice(1)}`
		: form
}

function isSecondVerb(joiner: string, verb: string, after: string | undefined): boolean {
	const lower = verb.toLowerCase()
	// "then" starts the next step: a listed verb there is a verb ("then start it").
	if (joiner === 'then') return VERBS.has(lower)
	const next = after?.trim().toLowerCase() ?? ''
	if (!VERBS.has(lower) || CLAUSE_WORDS.has(next)) return false
	return !AMBIGUOUS.has(lower) || DETERMINERS.has(next)
}

function english(text: string, tense: CommandTense): CommandTitle | undefined {
	const match = /^([A-Za-z]+)(\s.*)?$/su.exec(text)
	const first = match?.[1]
	if (!first || !VERBS.has(first.toLowerCase())) return undefined
	let rest = match?.[2] ?? ''
	// "the list of ...": the first word is a noun there.
	if (/^\s+of\b/iu.test(rest)) return undefined
	// "test results summary": a word that is as often a noun, followed by a noun, is a noun phrase.
	const next = /^\s+([A-Za-z]+)/u.exec(rest)?.[1]?.toLowerCase()
	if (AMBIGUOUS.has(first.toLowerCase()) && next && NOUN_AFTER.has(next)) return undefined
	// A second verb after "and" or "then" is inflected too, unless a clause follows it.
	rest = rest.replace(
		/\b(and|then)\s+([A-Za-z]+)(?=(\s+[A-Za-z]+)?)/u,
		(whole, joiner: string, verb: string, after?: string) =>
			isSecondVerb(joiner, verb, after) ? `${joiner} ${inflectWord(verb, tense)}` : whole,
	)
	const head = inflectWord(first, tense)
	return { text: `${head}${rest}`, verb: { start: 0, end: head.length } }
}

// Turkish verbs with a regular stem; the description's last word is the stem (the order form).
const TURKISH_STEMS = new Set(
	(
		'çalıştır göster listele say bul getir oluştur sil kur yükle indir denetle yaz kaldır ekle düzelt güncelle derle ' +
		'ölç karşılaştır kopyala başlat durdur değiştir sırala birleştir'
	).split(' '),
)
const TURKISH_VOWELS = 'aıoueiöü'
const BACK_ROUND = 'ou'
const FRONT_ROUND = 'öü'
const BACK_FLAT = 'aı'

/** The four-way vowel of a suffix after `stem`: ı, i, u or ü. */
function turkishFour(stem: string): string {
	const last = [...stem].reverse().find((c) => TURKISH_VOWELS.includes(c)) ?? 'e'
	if (BACK_ROUND.includes(last)) return 'u'
	if (FRONT_ROUND.includes(last)) return 'ü'
	if (BACK_FLAT.includes(last)) return 'ı'
	return 'i'
}

function turkishTense(stem: string, tense: CommandTense): string {
	if (tense === 'running') {
		const base = /[ae]$/u.test(stem) ? stem.slice(0, -1) : stem
		return `${base}${turkishFour(base)}yor`
	}
	const voiceless = 'fstkçşhp'.includes(stem.at(-1) ?? '')
	return `${stem}${voiceless ? 't' : 'd'}${turkishFour(stem)}`
}

function turkish(text: string, tense: CommandTense): CommandTitle | undefined {
	const match = /^(.*?)([\p{L}]+)$/su.exec(text)
	const stem = match?.[2]
	if (!stem || !match) return undefined
	const lower = stem.toLocaleLowerCase('tr')
	if (!TURKISH_STEMS.has(lower)) return undefined
	// Only a description that is more than the bare verb: the object comes first in Turkish.
	if (!match[1]?.trim()) return undefined
	const head = tense === 'infinitive' ? stem : turkishTense(lower, tense)
	return {
		text: `${match[1]}${head}`,
		verb: { start: match[1].length, end: match[1].length + head.length },
	}
}

/**
 * `text` in the tense of the row, and where its verb is: "Run the tests" becomes "Ran the tests"
 * with the verb at 0-3, "Testleri çalıştır" becomes "Testleri çalıştırdı" with the verb at the end.
 * Text that does not start with a listed verb (and does not end in a listed Turkish one) comes back
 * as written with `verb: null`, because no word in it is known to be the verb.
 */
export function commandTitle(text: string, tense: CommandTense): CommandTitle {
	return english(text, tense) ?? turkish(text, tense) ?? { text, verb: null }
}

/** `text` in the tense of the row; see `commandTitle`. */
export function inflectCommandTitle(text: string, tense: CommandTense): string {
	return commandTitle(text, tense).text
}

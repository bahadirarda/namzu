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
		'add analyze apply archive ask audit back benchmark build bundle cancel capture change check clean clear clone close collect ' +
		'commit compare compile compress configure confirm connect convert copy count create cut debug decompress delete ' +
		'deploy detect diff disable discard download dump edit enable estimate evaluate examine execute export extract ' +
		'fetch filter find fix format generate get inspect install kill launch list load locate lint make measure merge ' +
		'migrate move open pack parse pin ping print probe pull push put query read reindex reload remove rename replace reset resolve restart ' +
		'restore retry revert run save scan search send set share show sort split start stop strip submit sum switch sync tag ' +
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

/**
 * The first words of what the browser, screen and file-sharing tools say they are doing ("Capture
 * screenshot", "Go back"): a closed set those tools write, so each has its forms spelled out.
 */
const ACTION_WORDS: Readonly<Record<string, readonly [running: string, done: string]>> = {
	Accept: ['Accepting', 'Accepted'],
	Append: ['Appending', 'Appended'],
	Capture: ['Capturing', 'Captured'],
	Choose: ['Choosing', 'Chose'],
	Click: ['Clicking', 'Clicked'],
	Close: ['Closing', 'Closed'],
	Collapse: ['Collapsing', 'Collapsed'],
	Dismiss: ['Dismissing', 'Dismissed'],
	'Double-click': ['Double-clicking', 'Double-clicked'],
	Drag: ['Dragging', 'Dragged'],
	Expand: ['Expanding', 'Expanded'],
	Fill: ['Filling', 'Filled'],
	Find: ['Looking for', 'Looked for'],
	Focus: ['Focusing', 'Focused'],
	Go: ['Going', 'Went'],
	Hover: ['Hovering', 'Hovered'],
	List: ['Listing', 'Listed'],
	Move: ['Moving', 'Moved'],
	Open: ['Opening', 'Opened'],
	Press: ['Pressing', 'Pressed'],
	Read: ['Reading', 'Read'],
	Reload: ['Reloading', 'Reloaded'],
	'Right-click': ['Right-clicking', 'Right-clicked'],
	Screenshot: ['Capturing', 'Captured'],
	Scroll: ['Scrolling', 'Scrolled'],
	Select: ['Selecting', 'Selected'],
	Set: ['Setting', 'Set'],
	Share: ['Sharing', 'Shared'],
	Show: ['Showing', 'Showed'],
	Switch: ['Switching', 'Switched'],
	Toggle: ['Toggling', 'Toggled'],
	'Triple-click': ['Triple-clicking', 'Triple-clicked'],
	Type: ['Typing', 'Typed'],
	Upload: ['Uploading', 'Uploaded'],
	Wait: ['Waiting', 'Waited'],
	Zoom: ['Zooming', 'Zoomed'],
}

/** An action's caption in the tense of its row; one that does not open with a known word is as written. */
export function actionTitle(text: string, tense: CommandTense): string {
	const first = /^[A-Z][a-z]+(?:-[a-z]+)?(?= |$)/u.exec(text)?.[0]
	const forms = first && Object.hasOwn(ACTION_WORDS, first) ? ACTION_WORDS[first] : undefined
	if (!first || !forms || tense === 'infinitive') return text
	return `${forms[tense === 'running' ? 0 : 1]}${text.slice(first.length)}`
}

/** A script that ships in a skill's own folder, run by itself or by its interpreter. */
const SKILL_SCRIPT =
	/^(?:(?:bash|sh|zsh|python3?|node|ruby|pwsh|powershell|tsx)\s+(?:-\S+\s+)*)?(?:(["'])(?:(?:(?!\1).)*?[\\/])?skills[\\/]([^"'\\/]+)[\\/](?:(?:(?!\1).)*[\\/])?([^"'\\/]+\.(?:sh|py|js|mjs|cjs|ts|rb|ps1))\1|(?:[^\s"'|;&]*?[\\/])?skills[\\/]([^\s"'\\/|;&]+)[\\/](?:[^\s"'|;&]*[\\/])?([^\s"'\\/|;&]+\.(?:sh|py|js|mjs|cjs|ts|rb|ps1)))(?=\s|$)/u

const PLAIN_DATE =
	/^date(?:\s+(?:-u|-R|--utc|--iso-8601(?:=\S+)?|-I[a-z]*|\+(?:'[^']*'|"[^"]*"|[^\s'";|&<>]+)))*$/u

/**
 * The plainer words a few commands get when the model gave none of its own: a skill's script is
 * named with its skill, and a bare `date` is the date and time being read.
 */
export function namedCommandTitle(command: string, tense: 'running' | 'done'): string | undefined {
	const line = command.trim()
	if (/[\r\n]/u.test(line)) return undefined
	if (PLAIN_DATE.test(line))
		return `${tense === 'running' ? 'Checking' : 'Checked'} the date and time`
	const script = SKILL_SCRIPT.exec(line)
	if (!script) return undefined
	const skill = script[2] ?? script[4]
	const file = script[3] ?? script[5]
	const name = skill?.split('__').pop()
	return `${tense === 'running' ? 'Running' : 'Ran'} ${file} from the ${name} skill`
}

/**
 * What a command that succeeded did to the repository, read from the command itself. Only a single
 * command or a chain that stops at its first failure (`&&`) proves that each part of it happened.
 */
export function gitResultTitle(command: string): string | undefined {
	// What is quoted is a message or a path, never another command.
	// An option stays an option in quotes, so those are unquoted first.
	const bare = command
		.trim()
		.replace(/(["'])(-[\w=-]*)\1/gu, '$2')
		.replace(/"(?:\\.|[^"\\])*"|'[^']*'/gu, '""')
	// Anything but a plain command or an `&&` chain, a comment included, proves nothing.
	if (/[\r\n;|`]|\$\(|(?<!&)&(?!&)|(?:^|\s)#/u.test(bare)) return undefined
	let committed: 'Committed' | 'Amended' | undefined
	let picked = false
	let pushed = false
	let opened = false
	for (const part of bare.split('&&')) {
		const words = part.trim().split(/\s+/u)
		if (words.includes('--dry-run') || words.includes('--help')) continue
		// `--web` only opens the form in a browser.
		if (words[0] === 'gh' && words[1] === 'pr' && words[2] === 'create')
			opened ||= !words.includes('--web') && !words.includes('-w')
		if (words[0] !== 'git') continue
		let at = 1
		while (words[at] === '-C' || words[at] === '-c') at += 2
		const verb = words[at]
		const rest = words.slice(at + 1)
		// `commit --short` and its kind only show what would be committed; `push -n` pushes nothing.
		if (
			verb === 'commit' &&
			!rest.some((word) => ['--short', '--porcelain', '--long'].includes(word))
		)
			committed = rest.includes('--amend') ? 'Amended' : 'Committed'
		else if (verb === 'push') pushed ||= !rest.some((word) => /^-[A-Za-z]*n/.test(word))
		else if (verb === 'cherry-pick')
			picked ||= !rest.some((word) =>
				['--abort', '--quit', '--skip', '-n', '--no-commit'].includes(word),
			)
	}
	if (opened) return 'Created a pull request'
	const changed = committed ?? (picked ? 'Cherry-picked' : undefined)
	if (!changed) return pushed ? 'Pushed' : undefined
	if (pushed) return `${changed} and pushed`
	return changed === 'Amended' ? 'Amended a commit' : changed
}

/** `text` in the tense of the row; see `commandTitle`. */
export function inflectCommandTitle(text: string, tense: CommandTense): string {
	return commandTitle(text, tense).text
}

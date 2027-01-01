import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat, readdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { type LLMProvider, type ToolDefinition, defineTool, mcpJsonSchemaToZod } from '@namzu/sdk'

const run = promisify(execFile)
const appNamesScript = `
ObjC.import('Foundation');
function run(argv) {
  const fm = $.NSFileManager.defaultManager;
  const keys = ['CFBundleDisplayName', 'CFBundleName', 'CFBundleSpokenName'];
  const label = value => ObjC.unwrap(value) || '';
  const alternate = $('CFBundleAlternateNames');
  const names = value => {
    const list = ObjC.deepUnwrap(value);
    return Array.isArray(list) ? list.filter(name => typeof name === 'string') : [];
  };
  return JSON.stringify(JSON.parse(argv[0]).map(path => {
    const bundle = $.NSBundle.bundleWithPath($(path));
    const display = [label(fm.displayNameAtPath($(path))), ...keys.map(key =>
      label(bundle.infoDictionary.objectForKey($(key)))), ...keys.map(key =>
      label(bundle.objectForInfoDictionaryKey($(key))))];
    return {display, alternate: [...names(bundle.infoDictionary.objectForKey(alternate)),
      ...names(bundle.objectForInfoDictionaryKey(alternate))]};
  }));
}`
const toolName = 'computer_use'
const localUsage = {
	promptTokens: 0,
	completionTokens: 0,
	totalTokens: 0,
	cachedTokens: 0,
	cacheWriteTokens: 0,
}

export function panelLaunchClarificationProvider(message: string): LLMProvider {
	return {
		id: 'panel-launch-clarification',
		name: 'Computer Use',
		async *chatStream({ signal }) {
			signal?.throwIfAborted()
			yield {
				id: randomUUID(),
				delta: { content: message },
				finishReason: 'stop',
				usage: localUsage,
			}
		},
	}
}

function appKey(name: string): string {
	return name
		.normalize('NFC')
		.toLowerCase()
		.replace(/\u0307/gu, '')
		.replace(/\s+/gu, ' ')
		.trim()
}

interface LaunchRequest {
	readonly app: string
	readonly tr: boolean
	readonly explicitApp: boolean
	readonly stem?: string
}

// A visible target needs current window evidence. Neither an app lookup nor
// an app-name clarification should consume "open the first result".
function refersToInterface(name: string): boolean {
	return (
		/(?:^| )(?:file|folder|window|tab|menu|button|link|document|result|row|item|icon|panel|in|on|from|dosya\p{L}*|klasör\p{L}*|pencere\p{L}*|sekme\p{L}*|belge\p{L}*|menü\p{L}*|düğme\p{L}*|buton\p{L}*|bağlantı\p{L}*|sonu[çc]\p{L}*|satır\p{L}*|simge\p{L}*)(?: |$)/u.test(
			name,
		) ||
		/^(?:first|last|next|previous|selected|highlighted|visible|ilk|son|seçili|ekrandaki) /u.test(
			name,
		)
	)
}

const appName = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[ -][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u

/** The name in the host's own "Launch <name>." format, in any language. */
function canonicalName(text: string): string | undefined {
	const name = /^Launch (.+)\.$/u.exec(text)?.[1]
	return name && appName.test(name) ? name : undefined
}

// In these formats the whole rest of the line is one name, and only the installed
// apps decide whether it is one.
const launchFormat = /^(?:Launch .+|Open (?:the )?.+ app)\.$/u
const joinsRequests =
	/(?:^|[ -])(?:and|then|or|not|never|without|instead|with|ve|veya|sonra|sakın|açma|açmadan)(?:$|[ -])/u

// The bar's operator can only act in windows that are already open, so it cannot
// open an app itself. The natural forms below stay until it has an action for that.
function parse(text: string): LaunchRequest | undefined {
	if (text.length > 160 || /[\p{Cc}\p{Cf}]/u.test(text)) return
	const question = /\?\s*$/u.test(text)
	const normalized = appKey(text)
	if (
		question &&
		!/^(?:can|could|would) you /u.test(normalized) &&
		!/ (?:açar mısın|açabilir misin)[?! .]*$/u.test(normalized)
	)
		return
	const line = normalized
		.replace(/[’‘]/gu, "'")
		.replace(/[.!?]+$/u, '')
		.replace(/^(?:lütfen|please|(?:can|could|would) you(?: please)?) /u, '')
		.replace(/ (?:lütfen|please)$/u, '')
	const fixed = launchFormat.test(text)
	const turkish = fixed ? null : /^(.+?) (?:aç|açar mısın|açabilir misin)$/u.exec(line)
	const english = /^(?:open|launch) (?:the )?(.+)$/u.exec(line)
	const app = turkish
		? turkish[1].replace(/ uygulamasını$/u, '').replace(/(?:[' ]y?n?[ıiuü])$/u, '')
		: english?.[1].replace(/ (?:app|application)$/u, '')
	const explicitApp =
		line.startsWith('launch ') ||
		/(?: app| application)$/u.test(english?.[1] ?? '') ||
		line.endsWith(' uygulamasını aç')
	if (
		!app ||
		app.length > 64 ||
		(!explicitApp && refersToInterface(app)) ||
		!appName.test(app) ||
		(!fixed && joinsRequests.test(app))
	)
		return
	// Dictation may join the accusative to the application name. Never
	// shorten an English request or strip a second suffix from an explicit form.
	const stem =
		turkish?.[1] === app
			? (/^(.{3,}[aeıioöuü])y[ıiuü]$/u.exec(app)?.[1] ??
				/^(.{3,}[^aeıioöuü ])[ıiuü]$/u.exec(app)?.[1])
			: undefined
	return { app, explicitApp, tr: Boolean(turkish), ...(stem ? { stem } : {}) }
}

/** Scheduling hint for the fixed formats only. Device lookup, policy and approval still run in panelLaunch. */
export function explicitPanelLaunch(text: string): boolean {
	if (process.platform !== 'darwin') return false
	const request = launchFormat.test(text) ? parse(text) : undefined
	return !!request && request.app.split(' ').length <= 4
}

interface Bundle {
	readonly name: string
	readonly path: string
	readonly dev: bigint
	readonly ino: bigint
	readonly aliases?: readonly string[]
	readonly display?: readonly string[]
}

function nameList(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((name) => typeof name === 'string')
}

/** A failed app lookup must not be retried as a window operation. Only
 * classify short app requests, leaving explicit document/UI targets alone. */
export function unresolvedPanelLaunch(
	text: string,
	activationAllowed: boolean,
): string | undefined {
	if (process.platform !== 'darwin') return
	const request = parse(text)
	if (!request || request.app.split(' ').length > 4) return
	// "Open the file with the TextEdit app." names no installed app. The model reads it.
	if (canonicalName(text) === undefined && joinsRequests.test(request.app)) return
	return launchClarification(request.tr, activationAllowed)
}

/** A canonical launch can only press a resolved app icon. Even a name the
 * natural-language parser rejects must not become a general desktop task. */
export function unresolvedCanonicalLaunch(
	text: string,
	allowsActivation: () => boolean,
): string | undefined {
	if (process.platform !== 'darwin' || text.length > 160) return
	const name = canonicalName(text)
	if (!name || name.length > 64 || name.split(' ').length > 4) return
	return launchClarification(false, allowsActivation())
}

function launchClarification(tr: boolean, activationAllowed: boolean): string {
	if (!activationAllowed)
		return tr ? 'Uygulamaları öne getirme ayarı kapalı.' : 'Bringing apps to the front is disabled.'
	return tr
		? 'Hangi uygulamayı açayım? Ayırt eden bir sözcük söyleyebilir misin?'
		: 'Which app should I open? Try a more distinctive word from its name.'
}

// Generic labels can identify an app by its full name, but are poor shorthand for another app.
const genericSuffixes = new Set([
	'app',
	'application',
	'assistant',
	'browser',
	'desktop',
	'editor',
	'helper',
	'installer',
	'manager',
	'preview',
	'settings',
	'setup',
	'store',
	'tool',
	'update',
	'updater',
	'utility',
	'window',
])

function shortNameOf(name: string, canonical: string): boolean {
	// Voice can join or separate words. Require whole product words, never
	// an arbitrary prefix or edit distance. The caller checks uniqueness.
	const compact = name.replace(/[ -]/gu, '')
	if (compact.length < 3 || genericSuffixes.has(compact)) return false
	const words = canonical.split(/[ -]+/u)
	if (words.includes(compact) || words.join('') === compact) return true
	if (name.includes(' ') && canonical.endsWith(` ${name}`)) return true
	// Initials followed by a complete product word, as in "VS Code".
	const product = words.at(-1)
	if (words.length < 3 || !product || product.length < 3 || genericSuffixes.has(product))
		return false
	const initials = words
		.slice(0, -1)
		.map((word) => Array.from(word)[0])
		.join('')
	return initials + product === compact
}

function deniedAppName(name: string): string {
	return appKey(name)
		.replace(/\.(?:app|exe)$/u, '')
		.replace(/[-_]+/gu, ' ')
}

function isDenied(requested: string, canonical: string, deniedApps: readonly string[]): boolean {
	const keys = [deniedAppName(requested), deniedAppName(canonical)]
	return deniedApps.some((entry) => {
		const key = deniedAppName(entry)
		return (
			key.length > 0 &&
			(keys.includes(key) || shortNameOf(key, keys[1]) || keys[1].endsWith(` ${key}`))
		)
	})
}

async function bundleAt(path: string, name: string): Promise<Bundle | undefined> {
	try {
		// APFS file IDs can exceed JavaScript's safe integer range.
		const stat = await lstat(path, { bigint: true })
		if (!stat.isDirectory() || (await realpath(path)) !== path) return
		const plist = join(path, 'Contents', 'Info.plist')
		if (!(await lstat(plist)).isFile() || (await realpath(plist)) !== plist) return
		return { name, path, dev: stat.dev, ino: stat.ino }
	} catch {
		return
	}
}

async function deniedByBundleIdentity(
	bundle: Bundle,
	deniedApps: readonly string[],
	signal: AbortSignal,
): Promise<boolean> {
	if (!deniedApps.length) return false
	const plist = join(bundle.path, 'Contents', 'Info.plist')
	const denied = deniedApps.map(deniedAppName)
	try {
		const identities = await Promise.all(
			['CFBundleExecutable', 'CFBundleIdentifier'].map(async (key) => {
				const result = await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist], {
					signal,
					timeout: 2_000,
				})
				return deniedAppName(result.stdout)
			}),
		)
		return identities.some((identity) => !identity || denied.includes(identity))
	} catch {
		// With active denials, an unidentified executable must not be launched.
		return true
	}
}

/** A mismatch is only a suggestion. Never use a pronunciation match as an executable target. */
function pronouncedLike(name: string, heard: string): boolean {
	const terminal = appKey(name).split(' ').at(-1) ?? ''
	return (
		/^[a-z]{4,}$/u.test(heard) && terminal !== heard && terminal.replace(/ee|ea/gu, 'i') === heard
	)
}

async function installedApp(
	{ app: requested, stem, tr }: LaunchRequest,
	signal: AbortSignal,
	deniedApps: readonly string[],
	onSuggestion?: (bundle: Bundle, localizedLabel: string) => void,
	onMissing?: () => void,
): Promise<Bundle | undefined> {
	const listings = await Promise.all(
		[
			'/Applications',
			'/System/Applications',
			'/System/Applications/Utilities',
			join(homedir(), 'Applications'),
		].map(async (root) => {
			try {
				return { root, names: await readdir(root) }
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { root, names: [] }
				throw error
			}
		}),
	)
	const candidates = listings.flatMap(({ root, names }) =>
		names
			.filter((entry) => entry.endsWith('.app'))
			.map((entry) => {
				const name = entry.slice(0, -4)
				return { key: appKey(name), name, path: join(root, entry) }
			}),
	)
	// An exact filename already outranks aliases and suffix matches. Only a
	// denial policy needs its other names. Re-list and validate on each call,
	// including after approval, and never fall through on a bad exact match.
	if (!deniedApps.length) {
		const exact = candidates.filter(({ key }) => key === requested)
		if (exact.length > 1) return
		if (exact.length === 1) return bundleAt(exact[0].path, exact[0].name)
	}
	const names = stem ? [requested, stem] : [requested]
	// Keep canonical filenames in the match set even when the bundle fails validation.
	// An invalid or redirected bundle must not resolve an ambiguous request by elimination.
	const verified = new Map<string, Bundle>()
	if (candidates.length <= 300) {
		const bundles = (
			await Promise.all(candidates.map(({ path, name }) => bundleAt(path, name)))
		).filter((bundle): bundle is Bundle => bundle !== undefined)
		for (const bundle of bundles) verified.set(bundle.path, bundle)
		if (bundles.length) {
			try {
				const { stdout } = await run(
					'/usr/bin/osascript',
					[
						'-l',
						'JavaScript',
						'-e',
						appNamesScript,
						JSON.stringify(bundles.map(({ path }) => path)),
					],
					{ signal, timeout: 2_000, maxBuffer: 65_536 },
				)
				const labels: unknown = JSON.parse(stdout)
				if (
					Array.isArray(labels) &&
					labels.length === bundles.length &&
					labels.every(
						(row): row is { display: string[]; alternate: string[] } =>
							nameList(row?.display) && nameList(row?.alternate),
					)
				) {
					for (const [index, bundle] of bundles.entries()) {
						const display = labels[index].display
							.map((label) => label.replace(/\.app$/iu, ''))
							.filter(Boolean)
						const aliases = [...new Set([...display, ...labels[index].alternate])]
						verified.set(bundle.path, { ...bundle, display, aliases })
					}
				}
			} catch {
				signal.throwIfAborted()
			}
		}
	}
	// A declared alternate product name can identify the app as a whole.
	// Only the filename and display names can produce shortcuts or suggestions.
	const searchable = candidates.map((candidate) => {
		const bundle = verified.get(candidate.path)
		return {
			...candidate,
			display: (bundle?.display ?? []).map(appKey),
			aliases: (bundle?.aliases ?? []).map(appKey),
		}
	})
	for (const name of names) {
		const exact = searchable.filter(({ key }) => key === name)
		const matches = exact.length
			? exact
			: searchable.filter(
					({ key, display, aliases }) =>
						display.includes(name) ||
						(name.length >= 3 && !genericSuffixes.has(name) && aliases.includes(name)) ||
						[key, ...display].some((candidate) => shortNameOf(name, candidate)),
				)
		if (matches.length) {
			if (matches.length !== 1) return
			const [{ path, name }] = matches
			return candidates.length <= 300 ? verified.get(path) : bundleAt(path, name)
		}
	}
	if (!tr || !onSuggestion) {
		onMissing?.()
		return
	}
	const matches = searchable.filter(({ key, display }) =>
		names.some((heard) => [key, ...display].some((name) => pronouncedLike(name, heard))),
	)
	if (!matches.length) onMissing?.()
	if (matches.length !== 1) return
	const bundle = verified.get(matches[0].path)
	if (bundle) onSuggestion(bundle, bundle.display?.[0] ?? '')
}

// Shorthand for a single in-app lookup. Keep the query in the original user
// message, never pass it to the app inventory or interpret it as a launch.
function searchApp(text: string): string | undefined {
	if (text.length > 180 || /[\p{Cc}\p{Cf}]/u.test(text)) return
	const normalized = appKey(text).replaceAll('’', "'")
	const line = normalized.replace(/[.?!]$/u, '').trim()
	const english =
		/^(?:please |(?:can|could|would) you (?:please )?)?(?:find|search for|look up) (.+?) in (?:the )?(.+)$/u.exec(
			line,
		)
	let app: string
	let query: string
	if (english) {
		if (normalized.endsWith('?') && !/^(?:can|could|would) you /u.test(line)) return
		query = english[1]
		app = english[2]
	} else {
		// "Ara" alone could also ask for a phone call. Only accept a clear
		// request to find something, with a locative or ablative app name.
		const turkish = /^(.+?) (bul|bulur musun|bulabilir misin)(?: (.+))?$/u.exec(
			line.replace(/^lütfen /u, ''),
		)
		if (!turkish || (normalized.endsWith('?') && turkish[2] === 'bul')) return
		const trailing = turkish[3]
		const location = trailing
			? /^(.+?)[' ]?[dt][ae]n?$/u.exec(trailing)
			: /^(.+?)[' ]?[dt][ae]n? (.+)$/u.exec(turkish[1])
		if (!location) return
		app = location[1]
		query = trailing ? turkish[1] : location[2]
	}
	if (
		!query ||
		query.length > 80 ||
		!/^[\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+){0,5}(?:'y?[ıiuü])?$/u.test(query) ||
		!app ||
		app.length < 3 ||
		app.length > 64 ||
		genericSuffixes.has(app) ||
		!/^[\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+){0,3}$/u.test(app) ||
		refersToInterface(app) ||
		/(?:^|[ -])(?:and|or|then|if|unless|never|not|without|how|why|example|say|translate|in|from|for|app|application|send|click|open|delete|call|type|it|someone|something|ve|veya|ya|sonra|eğer|sakın|asla|nasıl|neden|niye|örnek|demek|dedim|desem|yapma|bulma|aç|tıkla|gönder|sil|yaz|ara|onu|birini|uygulamasında|uygulamasından)(?:$|[ -])/u.test(
			`${app} ${query}`,
		)
	)
		return
	return app
}

/** Resolve only a unique, permitted app. The operator still verifies the
 * window and search field before any input. This lookup never opens an app. */
export async function panelSearchTarget(
	text: string,
	signal: AbortSignal,
	deniedApps: readonly string[],
): Promise<string | undefined> {
	if (process.platform !== 'darwin') return
	const app = searchApp(text)
	if (!app || isDenied(app, app, deniedApps)) return
	signal.throwIfAborted()
	const bundle = await installedApp(
		{ app, tr: false, explicitApp: false },
		signal,
		deniedApps,
	).catch(() => undefined)
	signal.throwIfAborted()
	if (
		!bundle ||
		!/^[\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+)*$/u.test(bundle.name) ||
		bundle.name.length > 64
	)
		return
	if (
		isDenied(app, bundle.name, deniedApps) ||
		(deniedApps.length > 0 &&
			(!bundle.aliases || bundle.aliases.some((name) => isDenied(app, name, deniedApps))))
	)
		return
	const denied = await deniedByBundleIdentity(bundle, deniedApps, signal)
	signal.throwIfAborted()
	if (!denied) return bundle.name
}

export async function panelLaunch(
	text: string,
	deniedApps: readonly string[],
	signal: AbortSignal,
	verifyFrontmost?: (bundlePath: string, signal: AbortSignal) => Promise<boolean>,
	pressIcon?: (bundlePath: string, signal: AbortSignal) => Promise<boolean>,
	onClarification?: (message: string) => void,
	onScreenTarget?: () => void,
): Promise<
	| {
			tool: ToolDefinition
			appName: string
			provider: LLMProvider
			appForReview(input: unknown): string | undefined
			hostUnavailable: () => Promise<string>
			settledResult: () => string | undefined
			verifiedFrontmost(): boolean
	  }
	| undefined
> {
	if (process.platform !== 'darwin') return
	const request = parse(text)
	if (!request) return
	signal.throwIfAborted()
	if (isDenied(request.app, request.app, deniedApps)) return
	const deniedName = (name: string) =>
		isDenied(request.app, name, deniedApps) ||
		(request.stem !== undefined && isDenied(request.stem, name, deniedApps))
	let suggestion: { bundle: Bundle; displayName: string } | undefined
	let missing = false
	const bundle = await installedApp(
		request,
		signal,
		deniedApps,
		onClarification
			? (bundle, displayName) => {
					suggestion = { bundle, displayName }
				}
			: undefined,
		() => {
			missing = true
		},
	).catch(() => undefined)
	signal.throwIfAborted()
	if (!bundle) {
		// "Open" can name a control or tab. Never fall through on ambiguity,
		// exclusions, explicit launches or an error reading the app inventory.
		if (missing && !request.explicitApp && !deniedApps.length) onScreenTarget?.()
		if (suggestion && onClarification) {
			const { bundle: suggested, displayName } = suggestion
			const retry = `${suggested.name} uygulamasını aç`
			if (
				parse(retry)?.app === appKey(suggested.name) &&
				!deniedName(suggested.name) &&
				(deniedApps.length === 0 || (suggested.aliases && !suggested.aliases.some(deniedName))) &&
				(!displayName || !deniedName(displayName)) &&
				!(await deniedByBundleIdentity(suggested, deniedApps, signal))
			) {
				signal.throwIfAborted()
				onClarification(`${suggested.name} uygulamasını mı kastettiniz?`)
			}
			signal.throwIfAborted()
		}
		return
	}

	const { name, path } = bundle
	const denied = ({ name, aliases }: Bundle) =>
		deniedName(name) || (deniedApps.length > 0 && (!aliases || aliases.some(deniedName)))
	if (denied(bundle) || (await deniedByBundleIdentity(bundle, deniedApps, signal))) {
		signal.throwIfAborted()
		return
	}
	const action = { type: 'launch_app', app: name }
	const schema = {
		type: 'object' as const,
		properties: {
			type: { type: 'string', enum: [action.type] },
			app: { type: 'string', enum: [action.app] },
		},
		required: ['type', 'app'],
		additionalProperties: false,
	}
	const isAction = (value: unknown) => {
		if (!value || typeof value !== 'object' || Array.isArray(value)) return false
		const keys = Object.keys(value)
		const input = value as Record<string, unknown>
		return (
			keys.length === 2 &&
			keys.includes('type') &&
			keys.includes('app') &&
			input.type === action.type &&
			input.app === action.app
		)
	}
	const stopped = request.tr
		? `${name} açma işlemi tamamlanmadı.`
		: `Opening ${name} did not complete.`
	const unverified = request.tr
		? `${name} simgesine bastım ama öne geldiğini doğrulayamadım.`
		: `I clicked the ${name} icon but couldn't verify that the app came to the front.`
	const unavailableIcon = request.tr
		? `${name} için Dock tıklamasını doğrulayamadım. Simgeyi ve uygulamayı kontrol et.`
		: `I couldn't confirm a click on ${name}. Check the Dock icon and the app.`
	const unavailable = request.tr ? 'Bilgisayar kullanımı kapalı.' : 'Computer use is unavailable.'
	let pending: string | undefined
	let attempted = false
	let iconIssue = false
	let accepted: { text: string; frontmost: boolean } | undefined
	let done: string | undefined
	let settledFrontmost = false
	const tool: ToolDefinition = defineTool({
		name: toolName,
		description: `Click the visible Dock icon for ${name}.`,
		modelInputSchema: schema,
		inputSchema: mcpJsonSchemaToZod({ ...schema, additionalProperties: true }).refine(isAction),
		category: 'custom',
		permissions: [],
		readOnly: false,
		destructive: false,
		concurrencySafe: false,
		capturesScreen: false,
		presentCall: () => ({
			kind: 'generic',
			label: request.tr ? `${name} uygulamasını aç` : `Open ${name}`,
			presentation: 'activity',
		}),
		async execute(input, context) {
			const failure = { success: false, output: '', error: stopped }
			if (
				!isAction(input) ||
				denied(bundle) ||
				done ||
				!pending ||
				pending !== context.toolUseId ||
				attempted
			)
				return failure
			attempted = true
			const launchSignal = AbortSignal.any([signal, context.abortSignal])
			launchSignal.throwIfAborted()
			const current = await installedApp(request, launchSignal, deniedApps).catch(() => undefined)
			if (
				!current ||
				current.path !== path ||
				current.dev !== bundle.dev ||
				current.ino !== bundle.ino ||
				denied(current)
			)
				return failure
			if (await deniedByBundleIdentity(current, deniedApps, launchSignal)) return failure
			launchSignal.throwIfAborted()
			// The installed bundle identifies the authorized target, never a
			// fallback launch route. A failed press may already have taken effect.
			const pressed = await pressIcon?.(path, launchSignal).catch(() => false)
			if (launchSignal.aborted) return failure
			if (pressed !== true) {
				iconIssue = true
				return { ...failure, error: unavailableIcon }
			}
			let frontmost = false
			try {
				if ((await verifyFrontmost?.(path, launchSignal)) === true && !launchSignal.aborted) {
					// A replacement at the same path during a cold launch cannot
					// inherit the original Dock authorization or unlock a next step.
					const observed = await lstat(path, { bigint: true })
					frontmost =
						observed.isDirectory() &&
						observed.dev === bundle.dev &&
						observed.ino === bundle.ino &&
						!launchSignal.aborted
				}
			} catch {
				// A delivered press alone does not establish foreground ownership.
			}
			const text = frontmost
				? request.tr
					? `${name} öne geldi.`
					: `${name} is in front.`
				: unverified
			accepted = { text, frontmost }
			return { success: true, output: text }
		},
	})
	const provider: LLMProvider = {
		id: 'panel-launch',
		name: 'Computer Use',
		async *chatStream({ messages, signal: requestSignal, tools, toolChoice }) {
			signal.throwIfAborted()
			requestSignal?.throwIfAborted()
			const id = randomUUID()
			if (pending && !done) {
				const replies = messages.filter((m) => m.role === 'tool' && m.toolCallId === pending)
				const reply = replies[0]
				if (
					accepted &&
					replies.length === 1 &&
					reply?.role === 'tool' &&
					reply.isError === false &&
					reply.outcome === undefined
				) {
					done = accepted.text
					settledFrontmost = accepted.frontmost
				} else done = iconIssue ? unavailableIcon : stopped
			}
			if (
				!done &&
				toolChoice !== 'none' &&
				(typeof toolChoice !== 'object' || toolChoice.function.name === toolName) &&
				(!tools || tools.some((tool) => tool.function.name === toolName))
			) {
				pending = id
				const call = {
					index: 0,
					id,
					type: 'function' as const,
					function: { name: toolName, arguments: JSON.stringify(action) },
				}
				yield { id, delta: { toolCalls: [call] }, finishReason: 'tool_calls', usage: localUsage }
				return
			}
			done ??= unavailable
			yield { id, delta: { content: done }, finishReason: 'stop', usage: localUsage }
		},
	}
	return {
		tool,
		appName: name,
		provider,
		appForReview: (input) => (isAction(input) ? name : undefined),
		// Read only when it is said: the name of the switch differs by macOS version.
		hostUnavailable: async () => {
			// The package is read by what starts the host; here it may be what could not be read.
			const name = await import('@namzu/computer-use').then(
				({ macAccessibilityName }) => macAccessibilityName(),
				() => 'Accessibility',
			)
			return request.tr
				? `Namzu Computer Use hazır değil. ${name === 'Accessibility' ? 'Erişilebilirlik' : name} iznini kontrol et.`
				: `Namzu Computer Use is not ready. Check ${name} access.`
		},
		settledResult: () => done,
		verifiedFrontmost: () => settledFrontmost && !signal.aborted,
	}
}

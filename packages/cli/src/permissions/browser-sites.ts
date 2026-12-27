/**
 * `browser.sites`, compiled to the kernel's rule vocabulary.
 *
 * An operator writes one level per site:
 *
 * ```yaml
 * browser:
 *   sites:
 *     "https://github.com": act
 *     "https://*.example.com": read
 *     "*": ask
 * ```
 *
 * and the gate sees `argument_pattern` rules over the two arguments the
 * browser tools canonicalise: `browser.url` (the address a navigation loads)
 * and `browser_act.origin` (the page an action changes). The tools declare
 * `url` as a URL argument, so a rule tests it whole; the SDK's input schema
 * has already turned `HTTPS://GitHub.com.:443/x` into `https://github.com/x`,
 * so one spelling per site is enough.
 *
 * | Level  | `browser` navigate / tabs new | `browser_act` |
 * | ------ | ----------------------------- | ------------- |
 * | `deny` | deny                          | deny          |
 * | `read` | allow                         | deny          |
 * | `ask`  | review                        | review        |
 * | `act`  | allow                         | allow         |
 *
 * Order is the gate's first match: every `deny` first, then the other sites
 * from most to least specific (the same order `@namzu/browser`'s host policy
 * uses, so the gate and the host agree on which key decides), then `*`.
 * A `browser_act` call of action `steps` runs nothing itself: it is allowed, and each step is a
 * `browser_act` call of its own that the gate decides by these rules. A step they would ask about
 * does not run from inside the call, which stops there.
 *
 * Looking at the page (`snapshot`, `screenshot`, `scroll`, `wait_for`, `value`, `resize`, and
 * `tabs list|select|close`) is allowed: the browser tools are network tools,
 * which are reviewed even when read-only unless a rule allows them, and the
 * page being looked at is one the host already let stay loaded.
 *
 * The origin patterns are built here, from the SDK's canonical site key,
 * rather than from a glob: `https://github.com` must not match
 * `https://github.com.evil.example`, `https://evil.example/?https://github.com`
 * or `https://github.com:8443`.
 */

import {
	type AuthorizationRule,
	BROWSER_ACT_TOOL_NAME,
	BROWSER_TOOL_NAME,
	canonicalizeBrowserOrigin,
	canonicalizeBrowserSitePattern,
	canonicalizeBrowserUrl,
} from '@namzu/sdk'

export type BrowserSiteLevel = 'deny' | 'read' | 'ask' | 'act'

/** Site key (`https://github.com`, `https://*.example.com`, `http://localhost:*`, `*`) to level. */
export type BrowserSitesConfig = Readonly<Record<string, BrowserSiteLevel>>

export const BROWSER_SITE_LEVELS: readonly BrowserSiteLevel[] = ['deny', 'read', 'ask', 'act']

/** What an unlisted site gets when `*` is not written. */
export const DEFAULT_BROWSER_SITE_LEVEL: BrowserSiteLevel = 'ask'

export function isBrowserSiteLevel(value: unknown): value is BrowserSiteLevel {
	return typeof value === 'string' && (BROWSER_SITE_LEVELS as readonly string[]).includes(value)
}

export type BrowserSiteKeyVerdict =
	| { readonly ok: true; readonly key: string }
	| { readonly ok: false; readonly reason: string }

/** A site key as the gate and the host read it: `*`, or the SDK's canonical pattern. */
export function canonicalBrowserSiteKey(raw: string): BrowserSiteKeyVerdict {
	if (raw.trim() === '*') return { ok: true, key: '*' }
	const verdict = canonicalizeBrowserSitePattern(raw)
	return verdict.ok ? { ok: true, key: verdict.pattern } : { ok: false, reason: verdict.reason }
}

interface ParsedSite {
	readonly key: string
	readonly level: BrowserSiteLevel
	readonly scheme: string
	/** Exact host, or the suffix after `*.`. */
	readonly host: string
	readonly wildcardHost: boolean
	/** `*`, an explicit port, or '' for the scheme's default port. */
	readonly port: string
}

function parseSite(key: string, level: BrowserSiteLevel): ParsedSite | undefined {
	const match = /^(https?):\/\/(\*\.)?([^:]+)(?::(\*|\d+))?$/.exec(key)
	if (!match) return undefined
	return {
		key,
		level,
		scheme: match[1] ?? '',
		host: match[3] ?? '',
		wildcardHost: match[2] !== undefined,
		port: match[4] ?? '',
	}
}

/** Higher is more specific: exact host over wildcard, longer suffix first, exact port over `*`. */
function specificity(site: ParsedSite): number {
	return (site.wildcardHost ? 0 : 1_000_000) + site.host.length * 10 + (site.port === '*' ? 0 : 1)
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The regex source (unanchored) that matches exactly the canonical origins
 * a site key names. `*.` is one or more whole labels; `:*` is any port or
 * none; no port is the scheme's default only, which the canonical form
 * leaves out.
 */
function originSource(site: ParsedSite): string {
	const host = site.wildcardHost
		? `(?:[^./:?#@\\[\\]]+\\.)+${escapeRegExp(site.host)}`
		: escapeRegExp(site.host)
	const port = site.port === '*' ? '(?::\\d{1,5})?' : site.port === '' ? '' : `:${site.port}`
	return `${site.scheme}://${host}${port}`
}

type Decision = 'allow' | 'deny' | 'review'

const NAVIGATE: Record<BrowserSiteLevel, Decision> = {
	deny: 'deny',
	read: 'allow',
	ask: 'review',
	act: 'allow',
}

const ACT: Record<BrowserSiteLevel, Decision> = {
	deny: 'deny',
	read: 'deny',
	ask: 'review',
	act: 'allow',
}

function rulesFor(
	origin: string | undefined,
	level: BrowserSiteLevel,
	fallback = false,
): AuthorizationRule[] {
	// `*`: any value. `^` alone matches every string the argument can hold.
	const url = origin === undefined ? '^' : `^${origin}(?:[/?#]|$)`
	const act = origin === undefined ? '^' : `^${origin}$`
	return [
		{
			type: 'argument_pattern',
			toolNames: [BROWSER_TOOL_NAME],
			argument: 'url',
			pattern: url,
			decision: NAVIGATE[level],
			...(fallback ? { fallback: true } : {}),
		},
		{
			type: 'argument_pattern',
			toolNames: [BROWSER_ACT_TOOL_NAME],
			argument: 'origin',
			pattern: act,
			decision: ACT[level],
			...(fallback ? { fallback: true } : {}),
		},
	]
}

/**
 * Looking at the page the browser holds. These calls carry no address; the
 * host only ever holds a page the site rules let stay (or `about:blank`).
 * `tabs new` carries a `url` and is decided by the site rules instead.
 */
const PREDICATE_TOOLS = new WeakMap<AuthorizationRule, string>()

/** A rule that reads one tool's calls, and is known to decide nothing about any other tool. */
function toolPredicate(
	toolName: string,
	rule: Omit<Extract<AuthorizationRule, { type: 'predicate' }>, 'type'>,
): AuthorizationRule {
	const made: AuthorizationRule = {
		type: 'predicate',
		description: rule.description,
		decide: (call) => (call.toolName === toolName ? rule.decide(call) : null),
	}
	PREDICATE_TOOLS.set(made, toolName)
	return made
}

/** The one tool a predicate rule made here can decide, or undefined for any other rule. */
export function predicateRuleTool(rule: AuthorizationRule): string | undefined {
	return PREDICATE_TOOLS.get(rule)
}

const LOOKING: readonly AuthorizationRule[] = [
	{
		type: 'argument_pattern',
		toolNames: [BROWSER_TOOL_NAME],
		argument: 'action',
		pattern: '^(?:snapshot|screenshot|scroll|wait_for|value|resize)$',
		decision: 'allow',
	},
	{
		type: 'argument_pattern',
		toolNames: [BROWSER_TOOL_NAME],
		argument: 'op',
		pattern: '^(?:list|select|close)$',
		decision: 'allow',
	},
	// An allow rule reads a value that is not a declared URL as a command line, and `select` is a
	// shell keyword, so the `op` rule above never matches it: `tabs select` was asked about every
	// time. Read from the call itself, and only for `tabs`: other actions name a tab too.
	toolPredicate(BROWSER_TOOL_NAME, {
		description: 'Selecting or closing a tab is looking.',
		decide: (call) => {
			const input = call.toolInput as { action?: unknown; op?: unknown; tab?: unknown } | null
			return input?.action === 'tabs' &&
				(input.op === 'select' || input.op === 'close') &&
				typeof input.tab === 'string' &&
				/^t[0-9]+$/.test(input.tab)
				? 'allow'
				: null
		},
	}),
]

export interface CompiledBrowserSites {
	readonly rules: readonly AuthorizationRule[]
	/** The sites as compiled: canonical keys, `*` always present. */
	readonly sites: BrowserSitesConfig
	/** Entries that could not be compiled. The config reader refuses these first; this is the backstop. */
	readonly diagnostics: readonly string[]
}

/** Canonical keys, `*` filled in, unreadable entries reported. */
export function normalizeBrowserSites(sites: BrowserSitesConfig | undefined): {
	readonly sites: BrowserSitesConfig
	readonly diagnostics: readonly string[]
} {
	const out: Record<string, BrowserSiteLevel> = {}
	const diagnostics: string[] = []
	for (const [raw, level] of Object.entries(sites ?? {})) {
		if (!isBrowserSiteLevel(level)) {
			diagnostics.push(`browser.sites."${raw}": use deny, read, ask or act`)
			continue
		}
		const verdict = canonicalBrowserSiteKey(raw)
		if (!verdict.ok) {
			diagnostics.push(`browser.sites."${raw}": ${verdict.reason}`)
			continue
		}
		const existing = out[verdict.key]
		// The same site written twice (`https://GitHub.com` and
		// `https://github.com`): the narrower level holds, so a spelling can
		// never widen what another spelling said.
		out[verdict.key] = existing === undefined ? level : narrower(existing, level)
	}
	if (out['*'] === undefined) out['*'] = DEFAULT_BROWSER_SITE_LEVEL
	return { sites: out, diagnostics }
}

/** The narrower of two levels: `deny`, then `read`, then `ask`, then `act`. */
export function narrower(a: BrowserSiteLevel, b: BrowserSiteLevel): BrowserSiteLevel {
	return BROWSER_SITE_LEVELS.indexOf(a) <= BROWSER_SITE_LEVELS.indexOf(b) ? a : b
}

/** Compile `browser.sites` into gate rules, in the order the gate must try them. */
export function compileBrowserSites(sites: BrowserSitesConfig | undefined): CompiledBrowserSites {
	const normalized = normalizeBrowserSites(sites)
	const diagnostics = [...normalized.diagnostics]
	const parsed: ParsedSite[] = []
	for (const [key, level] of Object.entries(normalized.sites)) {
		if (key === '*') continue
		const site = parseSite(key, level)
		if (site) parsed.push(site)
		else diagnostics.push(`browser.sites."${key}": could not be read`)
	}
	const denies = parsed.filter((site) => site.level === 'deny')
	const others = parsed
		.filter((site) => site.level !== 'deny')
		.sort((a, b) => specificity(b) - specificity(a) || (a.key < b.key ? -1 : 1))
	const rules: AuthorizationRule[] = [
		// A blank tab is where the browser starts; it loads nothing.
		{
			type: 'argument_pattern',
			toolNames: [BROWSER_TOOL_NAME],
			argument: 'url',
			pattern: '^about:blank$',
			decision: 'allow',
		},
		// The call that carries several steps changes nothing: asking about it would cover none of them.
		toolPredicate(BROWSER_ACT_TOOL_NAME, {
			description: 'Each step of several is decided on its own.',
			decide: (call) =>
				(call.toolInput as { action?: unknown } | null)?.action === 'steps' ? 'allow' : null,
		}),
		...denies.flatMap((site) => rulesFor(originSource(site), 'deny')),
		...others.flatMap((site) => rulesFor(originSource(site), site.level)),
		// When the person wrote no `*`, the question for an unlisted site is the host's default, not
		// something they asked to be kept: bypass answers it, every other mode asks it as before.
		...rulesFor(
			undefined,
			normalized.sites['*'] ?? DEFAULT_BROWSER_SITE_LEVEL,
			!Object.keys(sites ?? {}).some((raw) => raw.trim() === '*'),
		),
		...LOOKING,
	]
	return { rules, sites: normalized.sites, diagnostics }
}

/** Pages this machine serves, which need no site question of their own. */
const LOOPBACK_ORIGIN =
	'^https?://(?:(?:[^/:]+\\.)?localhost|127(?:\\.\\d{1,3}){3}|\\[::1\\])(?::\\d{1,5})?$'

/**
 * The site rules for reading a page by its origin, which is how a tab the person opened in the
 * app's pane is read. They go ahead of the compiled rules, whose "looking" rules would otherwise
 * let such a read through unasked. A written `deny` first; then a page that needs no question of
 * its own (the agent's tab, or one already allowed since it loaded); then the written sites, this
 * machine's own pages (where `*` is not written), and `*`.
 */
export function browserReadRules(
	sites: BrowserSitesConfig | undefined,
	mayRead: (tab: string | undefined, origin: string) => boolean,
): AuthorizationRule[] {
	const normalized = normalizeBrowserSites(sites).sites
	const written = Object.entries(normalized)
		.filter(([key]) => key !== '*')
		.map(([key, level]) => parseSite(key, level))
		.filter((site): site is ParsedSite => site !== undefined)
	const anyWritten = Object.keys(sites ?? {}).some((raw) => raw.trim() === '*')
	const rule = (pattern: string, decision: Decision, fallback = false): AuthorizationRule => ({
		type: 'argument_pattern',
		toolNames: [BROWSER_TOOL_NAME],
		argument: 'origin',
		pattern,
		decision,
		...(fallback ? { fallback: true } : {}),
	})
	const forSite = (site: ParsedSite) => rule(`^${originSource(site)}$`, NAVIGATE[site.level])
	return [
		...written.filter((site) => site.level === 'deny').map(forSite),
		toolPredicate(BROWSER_TOOL_NAME, {
			description: 'This page needs no site question of its own.',
			decide: (call) => {
				const input = call.toolInput as {
					origin?: unknown
					tab?: unknown
				} | null
				if (typeof input?.origin !== 'string') return null
				const named = canonicalizeBrowserOrigin(input.origin)
				if (!named.ok) return null
				const tab = typeof input.tab === 'string' ? input.tab : undefined
				// A written `*` deny closes what no site rule opens, a page read before it included.
				const allowed = mayRead(tab, named.origin)
				return allowed && normalized['*'] !== 'deny' ? 'allow' : null
			},
		}),
		...written
			.filter((site) => site.level !== 'deny')
			.sort((a, b) => specificity(b) - specificity(a) || (a.key < b.key ? -1 : 1))
			.map(forSite),
		// Only where nobody wrote `*`: a written one is for every site not listed, these included.
		...(anyWritten ? [] : [rule(LOOPBACK_ORIGIN, 'allow')]),
		rule('^', NAVIGATE[normalized['*'] ?? DEFAULT_BROWSER_SITE_LEVEL], !anyWritten),
	]
}

/**
 * The site rules for pressing and typing where the browser is the app's pane, ahead of the compiled
 * ones: one yes to a page covers reading it and acting on it, the agent's tab or the person's, until
 * it loads another. It answers only where nobody wrote a rule for the site: a written `deny`,
 * `read`, `ask` or `act`, `*` included, holds as it does elsewhere. This machine's own pages need no
 * question, to open or to act on. A step that says it sends, deletes or pays is asked about on its
 * own whatever these say.
 */
export function browserActRules(
	sites: BrowserSitesConfig | undefined,
	mayAct: (tab: string | undefined, origin: string) => boolean,
): AuthorizationRule[] {
	const normalized = normalizeBrowserSites(sites).sites
	const written = Object.entries(normalized)
		.filter(([key]) => key !== '*')
		.map(([key, level]) => parseSite(key, level))
		.filter((site): site is ParsedSite => site !== undefined)
	// A written `*` is for every site not listed; then nothing here answers.
	if (Object.keys(sites ?? {}).some((raw) => raw.trim() === '*')) return []
	const listed = (origin: string) =>
		written.some((site) => new RegExp(`^${originSource(site)}$`).test(origin))
	const loopback = new RegExp(LOOPBACK_ORIGIN)
	const opensLocal = (url: string) => {
		try {
			const { origin } = new URL(url)
			return loopback.test(origin) && !listed(origin)
		} catch {
			return false
		}
	}
	return [
		toolPredicate(BROWSER_TOOL_NAME, {
			description: 'Opening a page of this machine needs no site question.',
			decide: (call) => {
				const url = (call.toolInput as { url?: unknown } | null)?.url
				return typeof url === 'string' && opensLocal(url) ? 'allow' : null
			},
		}),
		toolPredicate(BROWSER_ACT_TOOL_NAME, {
			description: 'This page needs no site question of its own.',
			decide: (call) => {
				const input = call.toolInput as { origin?: unknown; tab?: unknown } | null
				if (typeof input?.origin !== 'string') return null
				const named = canonicalizeBrowserOrigin(input.origin)
				if (!named.ok || listed(named.origin)) return null
				const tab = typeof input.tab === 'string' ? input.tab : undefined
				const held = mayAct(tab, named.origin)
				return loopback.test(named.origin) || held ? 'allow' : null
			},
		}),
	]
}

const BROWSER_TOOLS = new Set<string>([BROWSER_TOOL_NAME, BROWSER_ACT_TOOL_NAME])

/** A `[permissions]` rule that denies a browser tool, which the site rules must not get ahead of. */
function isBrowserDeny(rule: AuthorizationRule): boolean {
	switch (rule.type) {
		case 'deny_by_name':
			return rule.toolNames.some((name) => BROWSER_TOOLS.has(name))
		case 'argument_pattern':
			return rule.decision === 'deny' && rule.toolNames.some((name) => BROWSER_TOOLS.has(name))
		case 'custom_pattern':
			return (
				rule.decision === 'deny' &&
				(rule.pattern.startsWith(`^${BROWSER_TOOL_NAME}`) ||
					rule.pattern.startsWith(`^${BROWSER_ACT_TOOL_NAME}`))
			)
		default:
			return false
	}
}

/**
 * A rule that decides by a function names no tool, and the rules of several config layers are of
 * that kind: what such a rule denies of a browser call is asked of it here, ahead of the site rules.
 */
function browserDenyOf(rule: AuthorizationRule): AuthorizationRule[] {
	if (rule.type !== 'predicate') return []
	return [
		{
			...rule,
			decide: (call) =>
				BROWSER_TOOLS.has(call.toolName) && rule.decide(call) === 'deny' ? 'deny' : null,
		},
	]
}

/**
 * The session's rules with the site rules in them: a `[permissions]` deny
 * that names a browser tool first (it still wins), then the site rules, then
 * the rest of the table. An `allow` or `ask` for `browser` in the table is
 * reached only by a call no site rule decided (`back`, `forward`, `reload`).
 */
export function withBrowserSiteRules(
	tableRules: readonly AuthorizationRule[],
	siteRules: readonly AuthorizationRule[],
): AuthorizationRule[] {
	return [
		...tableRules.filter(isBrowserDeny),
		...tableRules.flatMap(browserDenyOf),
		...siteRules,
		...tableRules.filter((rule) => !isBrowserDeny(rule)),
	]
}

/**
 * Which key of `sites` decides `origin`, and at what level: a matching
 * `deny` first, else the most specific match, else `*`. The same answer the
 * compiled rules give; used to show the rule on the review screen.
 */
export function browserSiteRuleFor(
	sites: BrowserSitesConfig,
	origin: string,
): { readonly site: string; readonly level: BrowserSiteLevel } {
	const normalized = normalizeBrowserSites(sites).sites
	const parsed = Object.entries(normalized)
		.filter(([key]) => key !== '*')
		.map(([key, level]) => parseSite(key, level))
		.filter((site): site is ParsedSite => site !== undefined)
	const hits = parsed.filter((site) => new RegExp(`^${originSource(site)}$`).test(origin))
	const deny = hits.find((site) => site.level === 'deny')
	if (deny) return { site: deny.key, level: 'deny' }
	const best = hits.sort((a, b) => specificity(b) - specificity(a))[0]
	if (best) return { site: best.key, level: best.level }
	return { site: '*', level: normalized['*'] ?? DEFAULT_BROWSER_SITE_LEVEL }
}

/**
 * The origin a browser call opens or acts on, canonical, or `undefined` for
 * one that names none (`snapshot`, `back`, …).
 */
export function browserCallOrigin(toolName: string, input: unknown): string | undefined {
	if (typeof input !== 'object' || input === null) return undefined
	const record = input as Record<string, unknown>
	if (toolName === BROWSER_ACT_TOOL_NAME) {
		return typeof record.origin === 'string' ? record.origin : undefined
	}
	if (toolName === BROWSER_TOOL_NAME && typeof record.url === 'string') {
		const verdict = canonicalizeBrowserUrl(record.url)
		return verdict.ok && verdict.url !== 'about:blank' ? verdict.origin : undefined
	}
	return undefined
}

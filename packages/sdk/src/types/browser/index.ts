// ---------------------------------------------------------------------------
// The browser contract: what a browser host does for the `browser` and
// `browser_act` tools. The SDK owns the model-facing tools and this
// interface; a host package (for example `@namzu/browser`) owns the engine.
// ---------------------------------------------------------------------------

/** Every action the `browser` tool (observe and navigate) can ask for. */
export type BrowserObserveActionName =
	| 'navigate'
	| 'back'
	| 'forward'
	| 'reload'
	| 'snapshot'
	| 'screenshot'
	| 'scroll'
	| 'wait_for'
	| 'tabs'
	| 'value'
	| 'read_console'
	| 'read_network'
	| 'resize'

/** Every action the `browser_act` tool (change the page) can ask for. */
export type BrowserActActionName =
	| 'click'
	| 'type'
	| 'fill_form'
	| 'select'
	| 'press'
	| 'hover'
	| 'upload'
	| 'dialog'
	| 'drag'

export type BrowserActionName = BrowserObserveActionName | BrowserActActionName

export type BrowserScrollDirection = 'up' | 'down' | 'left' | 'right'

export type BrowserTabsOp = 'list' | 'select' | 'close' | 'new'

/** The shapes a `snapshot` can take; see {@link BrowserObserveAction}. */
export type BrowserSnapshotView = 'full' | 'interactive' | 'reading' | 'delta'

// ---------------------------------------------------------------------------
// Capabilities — frozen at host construction; the model reads them through
// the tools' descriptions and schemas.
// ---------------------------------------------------------------------------

export interface BrowserCapabilities {
	/** Which engine drives the browser, in words: `local-chromium`, `windows-cdp`. */
	readonly engine: string
	/** The browser window is not shown. */
	readonly headless: boolean
	/** `screenshot` can return an image. */
	readonly screenshot: boolean
	/** `upload` can attach a local file to a file input. */
	readonly upload: boolean
	/**
	 * The host keeps what a page logs and requests, and answers
	 * `read_console` and `read_network`. Absent: those two are not offered.
	 */
	readonly pageLog?: boolean
	/**
	 * The host takes `click` with `coordinate` or `button`, and `drag`. A coordinate is a pixel of
	 * the latest screenshot it returned of the visible part of the tab, and the host refuses it once
	 * the page has loaded, moved or scrolled since. Absent: none of the three is offered.
	 */
	readonly pointer?: boolean
	/**
	 * The host drives an app's pane and can read and use the tabs the person opened there. The
	 * reading calls then take `tab` and `origin`, and an act that sends, deletes or pays says so in
	 * `effect`, which the person is asked about.
	 */
	readonly personTabs?: boolean
	/**
	 * Exact action subset when known. Absent: every action whose broad flag
	 * above allows it. Actions outside the subset are removed from the model
	 * schema and refused before the host is called.
	 */
	readonly supportedActions?: readonly BrowserActionName[]
	/**
	 * The most snapshot text one call returns. The tool cuts anything longer.
	 * Absent: {@link BROWSER_SNAPSHOT_MAX_CHARS}.
	 */
	readonly snapshotMaxChars?: number
	/** The host takes `resize`: the size a page of the agent's is laid out at, and light or dark. */
	readonly viewport?: boolean
	/**
	 * Why the browser cannot be used at all — the engine is not installed,
	 * the profile is missing. Present, both tools stay mounted, say this in
	 * their descriptions and refuse every call with it, so the model reads
	 * the reason once and tells the user instead of retrying.
	 */
	readonly unavailableReason?: string
}

/** Default and ceiling of snapshot text per call, in characters. */
export const BROWSER_SNAPSHOT_MAX_CHARS = 20_000

/** Longest `wait_for` the tool accepts, in milliseconds. */
export const BROWSER_WAIT_MAX_MS = 30_000

/** Most elements one find (`snapshot` with `query` or `role`) returns. */
export const BROWSER_FIND_MAX_MATCHES = 20

/** Most fields one `fill_form` call may set. */
export const BROWSER_FILL_FORM_MAX_FIELDS = 20

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * What the `browser` tool asks of the host. Every URL here has already been
 * canonicalised by the tool (see `canonicalizeBrowserUrl`): only http, https
 * or `about:blank`, no credentials, never a cloud metadata address.
 */
/**
 * The tab a call is on. Absent means the tab the host takes the call to mean: its active one, or,
 * over a pane whose person's tabs it can read, the tab in front there.
 */
export interface BrowserTabTarget {
	readonly tab?: string
}

/**
 * The tab a reading call is on, and the origin it expects there. A tab the person opened is read
 * only with its origin named, which is what permission for the read is given for.
 */
export interface BrowserReadTarget extends BrowserTabTarget {
	readonly origin?: string
}

export type BrowserObserveAction =
	| ({ readonly action: 'navigate'; readonly url: string } & BrowserTabTarget)
	| ({ readonly action: 'back' } & BrowserTabTarget)
	| ({ readonly action: 'forward' } & BrowserTabTarget)
	| ({ readonly action: 'reload' } & BrowserTabTarget)
	| ({
			readonly action: 'snapshot'
			readonly ref?: string
			readonly cursor?: string
			/**
			 * What to return. `full` (default): the page as a tree. `interactive`: only
			 * the elements a call can act on, one per line. `reading`: the page's text
			 * without markup. `delta`: only the lines added and removed since the last
			 * snapshot this tab returned.
			 */
			readonly view?: BrowserSnapshotView
			/** Find: elements whose name or text contains this (case-insensitive). Up to {@link BROWSER_FIND_MAX_MATCHES}. */
			readonly query?: string
			/** Find: only elements of this ARIA role; with `query`, the role and the name both must match. */
			readonly role?: string
	  } & BrowserReadTarget)
	| ({
			readonly action: 'screenshot'
			readonly ref?: string
			readonly fullPage?: boolean
	  } & BrowserReadTarget)
	| ({
			readonly action: 'scroll'
			readonly direction: BrowserScrollDirection
			readonly ref?: string
			/** Screens to scroll; the host's default when absent. */
			readonly amount?: number
	  } & BrowserTabTarget)
	| ({
			readonly action: 'wait_for'
			readonly text?: string
			readonly textGone?: string
			readonly timeMs?: number
			/** Wait until the page is quiet: no DOM change and no request in flight for a short window. */
			readonly stable?: boolean
	  } & BrowserReadTarget)
	| ({
			/**
			 * Lay the page out at a size of its own, and as light or dark. It holds for the tab across
			 * reloads until changed. A host refuses it on a tab a person opened.
			 */
			readonly action: 'resize'
			/** The size in CSS pixels, or `own` for the browser's own. Absent: as it is. */
			readonly size?: { readonly width: number; readonly height: number } | 'own'
			/** What `prefers-color-scheme` answers. Absent: as it is. */
			readonly colorScheme?: 'light' | 'dark'
	  } & BrowserTabTarget)
	| ({
			/**
			 * What the active tab's page logged (`read_console`), or the requests
			 * it made (`read_network`), since it loaded.
			 */
			readonly action: 'read_console' | 'read_network'
			/** Only entries containing this (case-insensitive). */
			readonly query?: string
	  } & BrowserReadTarget)
	| ({
			/** Read one element's current value and state, without a snapshot. */
			readonly action: 'value'
			readonly ref: string
	  } & BrowserReadTarget)
	| {
			readonly action: 'tabs'
			readonly op: BrowserTabsOp
			/** `select` and `close`: the tab id from `list` or a page header. */
			readonly tab?: string
			/** `new`: the address to open; `about:blank` when absent. */
			readonly url?: string
			/**
			 * `select`: the person should see this tab. A host that can put it in front of them does,
			 * and says in the result's `message` whether it is there.
			 */
			readonly show?: boolean
	  }

export interface BrowserFormField {
	readonly ref: string
	/** Text for a text box; `true`/`false` for a checkbox; the option's label for a select. */
	readonly value: string
}

/**
 * What a `click` or `hover` aims at: a ref from the latest snapshot, or, when
 * the snapshot has no ref for it, the element's role and accessible name, or
 * its visible text. Exactly one of the three forms is set. A host refuses a
 * role/name or text that matches no element or several, and lists the
 * candidates ({@link BrowserTargetUnclear}).
 */
export interface BrowserTarget {
	readonly ref?: string
	/** With `name`: an ARIA role such as `button` or `menuitem`. */
	readonly role?: string
	/** With `role`: the accessible name, matched as text. */
	readonly name?: string
	/** The element's visible text, matched as text. */
	readonly text?: string
}

/** A point of a screenshot, `[x, y]` in its pixels from the top left. */
export type BrowserPoint = readonly [x: number, y: number]

/** The change a `browser_act` call makes. */
export type BrowserActOperation =
	| ({
			readonly action: 'click'
			readonly doubleClick?: boolean
			/** `right` opens what the page shows on a right click. Absent: the left button. */
			readonly button?: 'left' | 'right'
			/** In place of the other target forms: the point clicked. */
			readonly coordinate?: BrowserPoint
	  } & BrowserTarget)
	| {
			/** Press at the start, move, release at the end. */
			readonly action: 'drag'
			/** The start: a ref, or `coordinate`. Exactly one. */
			readonly ref?: string
			readonly coordinate?: BrowserPoint
			/** The end: `toRef`, or `toCoordinate`. Exactly one. */
			readonly toRef?: string
			readonly toCoordinate?: BrowserPoint
	  }
	| {
			readonly action: 'type'
			readonly ref: string
			readonly text: string
			/** Press Enter after typing. */
			readonly submit?: boolean
			/** Send real key events, one key at a time, instead of setting the value. */
			readonly keys?: boolean
			/** Empty the field first. This is also what happens when neither `clear` nor `append` is set. */
			readonly clear?: boolean
			/** Keep what the field holds and add the text after it. */
			readonly append?: boolean
	  }
	| { readonly action: 'fill_form'; readonly fields: readonly BrowserFormField[] }
	| { readonly action: 'select'; readonly ref: string; readonly values: readonly string[] }
	| { readonly action: 'press'; readonly key: string; readonly ref?: string }
	| ({ readonly action: 'hover' } & BrowserTarget)
	| { readonly action: 'upload'; readonly ref: string; readonly path: string }
	| { readonly action: 'dialog'; readonly accept: boolean; readonly promptText?: string }

/**
 * What the `browser_act` tool asks of the host.
 *
 * `origin` is the page origin the model read from the snapshot header
 * (`Page: <origin> — …`), canonicalised by the tool. **The host MUST compare
 * it with the live origin of the page it is about to act on, immediately
 * before acting, and throw a {@link BrowserOriginMismatch} without acting
 * when they differ.** That comparison is what binds an approval of "click
 * Place order on shop.example.com" to shop.example.com: a redirect between
 * the snapshot and the click must not carry the click to another site.
 *
 * A host MAY go ahead when the live origin differs but the site rules treat
 * the live origin exactly as they treat the named one (both at the level
 * that needs no review), as long as it says so in the result's `message`.
 * Where the rules would differ it MUST refuse.
 */
export type BrowserActAction = BrowserActOperation & {
	/** The tab to act on. */
	readonly tab?: string
	/**
	 * What the step does where it cannot be taken back: it sends or publishes, deletes, or pays. A
	 * host over an app's pane asks the person first, and refuses a press it can tell sends a form
	 * without it.
	 */
	readonly effect?: BrowserActEffect
	readonly origin: string
	/** Return a snapshot of the page after the action. */
	readonly snapshot?: boolean
}

/** What an act does where it cannot be taken back. */
export type BrowserActEffect = 'send' | 'delete' | 'pay'

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

/** The page an action left the browser on, as the host observed it. */
export interface BrowserPageInfo {
	/** Canonical origin (`https://github.com`), or `null` for `about:blank`. */
	readonly origin: string
	readonly url: string
	/** The document title. Page-controlled: the tool quotes and cuts it. */
	readonly title: string
	/** The tab's id, e.g. `t1`. */
	readonly tab: string
}

export interface BrowserTabInfo extends BrowserPageInfo {
	readonly active: boolean
	/**
	 * Whose tab it is, over a pane that lists the person's too. A person's tab is listed by its
	 * origin only: `url` and `title` are empty.
	 */
	readonly owner?: 'person' | 'agent'
	/** The tab in front in the pane. */
	readonly front?: boolean
	/** False for a tab that has not loaded its page since the app started. */
	readonly loaded?: boolean
}

export interface BrowserSnapshot {
	readonly page: BrowserPageInfo
	/**
	 * The accessibility tree as text, one element per line, each actionable
	 * element carrying `[ref=eN]`. Page-controlled: the tool wraps it as
	 * untrusted content.
	 */
	readonly text: string
	/** Present when more text follows; pass it back as `cursor`. */
	readonly nextCursor?: string
}

export interface BrowserScreenshot {
	readonly page: BrowserPageInfo
	readonly data: Uint8Array
	readonly mimeType: 'image/png' | 'image/jpeg'
	readonly width: number
	readonly height: number
}

/**
 * What an action did to the page, worked out by the host from the page before
 * and after it: the one thing a model needs to tell a click that worked from
 * one that did nothing. The counts and `settle` are the host's words; the
 * lines and addresses are page text, so the tool shows them inside the
 * untrusted envelope.
 */
export interface BrowserEffect {
	/** Input was dispatched to the page. */
	readonly dispatched?: true
	/** A main-frame navigation committed during the action. */
	readonly navigationCommitted?: boolean
	/** A dialog paused the page before it could settle. */
	readonly dialogPending?: true
	/** The page's address before and after, when it changed. Page-controlled. */
	readonly urlChanged?: { readonly from: string; readonly to: string }
	/** How many lines of the page's tree appeared and disappeared. */
	readonly added: number
	readonly removed: number
	/** The first few lines that appeared, and the first few that went. Page text. */
	readonly addedLines: readonly string[]
	readonly removedLines: readonly string[]
	/** A new tab opened and the page the action ran on did not change. */
	readonly newTab?: boolean
	/**
	 * Present only when nothing visible changed but the page sent requests
	 * (fetch, XHR or a document, never images, scripts or beacons): the first
	 * few by method and path, with no query string. The paths are chosen by the
	 * site, so the tool shows them inside the untrusted envelope.
	 */
	readonly requests?: readonly { readonly method: string; readonly path: string }[]
	/** How many requests the page sent; may exceed `requests`. Present with it. */
	readonly requestCount?: number
	/** Whether the page went quiet before the host looked, and how long it waited. */
	readonly settle?: { readonly quiet: boolean; readonly waitedMs: number; readonly capMs: number }
}

/** One element's current value and state, from `value`. Page-controlled. */
export interface BrowserValue {
	readonly page: BrowserPageInfo
	readonly ref: string
	readonly role?: string
	readonly name?: string
	/** What the control holds: the text of a field, the chosen option(s) of a select, the position of a slider. Absent when it holds none. */
	readonly value?: string
	/** `checked`, `selected`, `disabled`, `expanded`, `pressed`, `readonly`, `required`, `invalid`, as set. */
	readonly state: readonly string[]
	/** For a select: every option's label, the chosen ones listed in `value`. */
	readonly options?: readonly string[]
	/** The field is a password or one-time code; its value is not shown. */
	readonly hidden?: boolean
}

/**
 * What an action produced. Every field is optional because actions differ;
 * the tool renders whichever are present.
 */
export interface BrowserResult {
	/** The preferred pane failed to open and this result came from the host's own browser. */
	readonly paneFallback?: { readonly reason: string }
	/** The page after the action. */
	readonly page?: BrowserPageInfo
	/**
	 * The host's own note, in the host's words — "download of report.pdf
	 * cancelled", "dialog accepted". Never page text: the tool shows it
	 * outside the untrusted envelope.
	 */
	readonly message?: string
	readonly snapshot?: BrowserSnapshot
	readonly screenshot?: BrowserScreenshot
	readonly tabs?: readonly BrowserTabInfo[]
	/** With a tab list from a pane: whether the person can see that pane now. */
	readonly paneShowing?: boolean
	/** A held page dialog. Its message is page-controlled. */
	readonly dialog?: { readonly type: 'alert' | 'confirm' | 'prompt'; readonly message: string }
	/** `browser_act`: what the action did to the page. */
	readonly effect?: BrowserEffect
	/** `value`: the element's value and state. */
	readonly value?: BrowserValue
	/** `read_console`: what the page logged, oldest first. */
	readonly console?: readonly BrowserConsoleEntry[]
	/** `read_network`: the page's requests, oldest first. */
	readonly network?: readonly BrowserRequestEntry[]
}

/** One line a page wrote to its console, or an error nothing caught. Page-controlled. */
export interface BrowserConsoleEntry {
	/** `error`, `warning`, `log`, `info`, `debug`, or another console method's word. */
	readonly level: string
	readonly text: string
	/** Where it was written from, when the engine knows: an address. */
	readonly source?: string
	readonly line?: number
}

/**
 * One request a page made: its address and how it ended. Headers and bodies
 * are not part of it. Page-controlled.
 */
export interface BrowserRequestEntry {
	readonly method: string
	readonly url: string
	/** What kind of request: `document`, `script`, `fetch`, `image`. */
	readonly kind: string
	/** The answer's HTTP status; absent while none has arrived. */
	readonly status?: number
	/** Why no answer arrived: the engine's own error name. */
	readonly failure?: string
}

/** What a snapshot said about one ref, for labelling a call before it runs. */
export interface BrowserRefDescription {
	/** ARIA role: `button`, `link`, `textbox`. */
	readonly role: string
	/** Accessible name. Page-controlled. */
	readonly name?: string
}

/** Who and where, for labels and reviews. May change between calls. */
export interface BrowserSessionInfo {
	/** The profile the browser runs under. */
	readonly profile?: string
	/** Canonical origin of the active tab, when the host knows it. */
	readonly origin?: string
}

// ---------------------------------------------------------------------------
// Structural errors. Hosts throw values carrying these shapes; the tools
// recognise them by shape, so a separately installed host and SDK need not
// share an error class.
// ---------------------------------------------------------------------------

/** The live page is not on the origin a `browser_act` call named. Nothing was done. */
export interface BrowserOriginMismatch {
	readonly code: 'browser_origin_mismatch'
	readonly expected: string
	readonly actual: string
	readonly message: string
}

/** The ref is not on the current page: it came from an older snapshot. Nothing was done. */
export interface BrowserStaleRef {
	readonly code: 'browser_stale_ref'
	readonly ref: string
	readonly message: string
}

/** Why the page needs a person. */
export type BrowserHumanRequiredReason =
	| 'sign-in'
	| 'two-factor'
	| 'captcha'
	| 'bot-block'
	| 'http-auth'
	| 'credential-field'

/**
 * The page needs a person: a sign-in, a second factor, a CAPTCHA, a bot
 * wall, or a field that takes a password or one-time code. The agent must
 * stop and hand over; it never signs in, solves or types a credential.
 */
export interface BrowserHumanRequired {
	readonly code: 'browser_human_required'
	readonly reason: BrowserHumanRequiredReason
	readonly origin: string
	readonly message: string
	readonly profile?: string
	/** The command that opens a visible window on this profile, e.g. `namzu browser login work https://…`. */
	readonly loginCommand?: string
}

/**
 * A page-changing action started and did not report a clean completion. The
 * page may already have changed, so replaying it is unsafe.
 */
export interface BrowserOutcomeUnknown {
	readonly code: 'browser_outcome_unknown'
	readonly action: BrowserActionName
	readonly outcome: 'unknown'
	readonly retrySafety: 'unsafe'
	readonly message: string
}

/**
 * An action failed before it did anything: the element was not reachable
 * (covered, hidden, disabled, not stable) and the page was not touched. The
 * model may take a fresh snapshot and try once more.
 */
export interface BrowserNoEffect {
	readonly code: 'browser_no_effect'
	readonly action: BrowserActionName
	readonly outcome: 'unchanged'
	readonly retrySafety: 'once-after-snapshot'
	readonly message: string
}

/** One element a role/name or text target could have meant. */
export interface BrowserTargetCandidate {
	readonly role: string
	readonly name: string
}

/**
 * A role/name or text target matched no element, or more than one. Nothing
 * was done; `candidates` lists what matched (at most a handful).
 */
export interface BrowserTargetUnclear {
	readonly code: 'browser_target_unclear'
	readonly matches: number
	readonly candidates: readonly BrowserTargetCandidate[]
	/** What the model asked for, in the host's words, e.g. `button "Save"`. */
	readonly wanted: string
	readonly message: string
}

/** The site policy does not allow this origin at the level the call needs. */
export interface BrowserSiteDenied {
	readonly code: 'browser_site_denied'
	readonly origin: string
	readonly message: string
}

export type BrowserHostError =
	| BrowserOriginMismatch
	| BrowserStaleRef
	| BrowserHumanRequired
	| BrowserOutcomeUnknown
	| BrowserNoEffect
	| BrowserTargetUnclear
	| BrowserSiteDenied

// ---------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------

export interface BrowserCallOptions {
	/** Fires when the call is cancelled or times out. */
	readonly signal?: AbortSignal
	/** The turn the call belongs to; calls of one reply share it. */
	readonly turnId?: string
	/**
	 * For `observe`: the reply tells the person this page is open, so the tab the call opens or goes
	 * to is not one a host closes when the turn ends.
	 */
	readonly keep?: boolean
}

/** One field of what an act writes, or of the form a press sends: the page's name for it. */
export interface BrowserActField {
	readonly name?: string
	readonly value?: string
	/** A password, a card detail or another hidden field: no value is given. */
	readonly hidden?: true
}

/**
 * What a person is shown of one act before answering it, in the page's own words. Read from the
 * page, so it can lie; a host shows it as the page's, never as its own.
 */
export interface BrowserActSubject {
	/** The origin of the page the act is on. */
	readonly site: string
	/** The page's address, its query values blanked. */
	readonly address?: string
	/** The control the act is on: its kind and the name the page shows for it. */
	readonly element?: {
		readonly kind: 'button' | 'link' | 'field' | 'checkbox' | 'radio' | 'list' | 'item'
		readonly name?: string
	}
	/** What the act writes or chooses. */
	readonly fields?: readonly BrowserActField[]
	/** What the form holds that this press sends, where that can be told. */
	readonly sends?: readonly BrowserActField[]
	/** The origin the press sends to or opens, where it is another than `site`. */
	readonly destination?: string
	/** The words of the page dialog the act answers. */
	readonly message?: string
}

/**
 * A browser the tools drive. Implementations live outside `@namzu/sdk`.
 *
 * The host is where the site policy is enforced after the fact: whatever the
 * gate approved, the host re-checks the page a navigation, redirect or popup
 * actually landed on, and the live origin before every `act`.
 */
export interface BrowserHost {
	readonly id: string
	readonly capabilities: BrowserCapabilities

	/** Observe or navigate. Throws a {@link BrowserHostError} shape to refuse. */
	observe(action: BrowserObserveAction, options?: BrowserCallOptions): Promise<BrowserResult>
	/**
	 * Change the page. MUST check `action.origin` against the live page first
	 * (see {@link BrowserActAction}). Throws a {@link BrowserHostError} shape
	 * to refuse.
	 */
	act(action: BrowserActAction, options?: BrowserCallOptions): Promise<BrowserResult>

	/**
	 * What the most recent snapshot said about `ref`, synchronously and
	 * without touching the page, for the label a person approves. Undefined
	 * when the ref is unknown. `tab` is the one the call names, when it does.
	 */
	describeRef?(ref: string, tab?: string): BrowserRefDescription | undefined
	/**
	 * What a call is about, read from the page for the person who is asked about it: the site, and
	 * for an act what it is done to. Changes nothing; undefined when it cannot be told.
	 */
	describeAct?(
		action: BrowserObserveAction | BrowserActAction,
	): Promise<BrowserActSubject | undefined>
	/**
	 * Throws what the call would be refused with if it ran now, so nobody is asked about a call
	 * that cannot run. Reads only; {@link observe} and {@link act} check again when they run.
	 * Whatever it throws is told to the model as the refusal, so it throws for nothing else. It is
	 * not asked about a call that follows another browser call in the same batch.
	 */
	checkBeforeReview?(action: BrowserObserveAction | BrowserActAction): Promise<void>
	/** The current profile and page, synchronously, for labels. */
	session?(): BrowserSessionInfo

	initialize?(): Promise<void>
	dispose?(): Promise<void>
}

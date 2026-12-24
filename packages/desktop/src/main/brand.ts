import {
	type ResolvedBrand,
	brandAgentName,
	brandText,
	brandName as nameOf,
	resolveBrand,
} from '@namzu/sdk/brand'

/**
 * The brand in force for this app, read once at start. A pack added or removed takes effect at the next
 * start, so nothing here changes while the app runs. This is the one source main-process code reads:
 * titles, the tray, notifications and dialogs go through {@link brandName} and {@link brandWords}.
 */

let current: ResolvedBrand | null = null
let problems: readonly string[] = []

/** Read the brand from the Namzu home folder. A brand that cannot be read leaves the product as Namzu. */
export function initBrand(
	home: string,
	env: NodeJS.ProcessEnv = process.env,
): ResolvedBrand | null {
	try {
		const found = resolveBrand({ home, env })
		current = found.brand
		problems = found.problems
	} catch (error) {
		current = null
		problems = [
			`The brand could not be read: ${error instanceof Error ? error.message : String(error)}`,
		]
	}
	return current
}

export const activeBrand = (): ResolvedBrand | null => current
export const brandProblems = (): readonly string[] => problems

/** The product name: the brand's, or Namzu. */
export const brandName = (): string => nameOf(current)

/** The name the agent uses for itself, which a brand can set apart from the product's. */
export const agentName = (): string => brandAgentName(current)

/** The head of a voice that answers: who the agent is when somebody asks. The engine puts the same
 * words at the head of a live screen session, under the same name. */
export function liveIdentity(name = agentName()): string {
	return `You are ${name}. When asked who or what you are, say you are ${name} and do not claim to be any other product. If asked which model works underneath, say truthfully which one if you know it, and say that you do not know if you do not.`
}

/** A sentence for a person with the product name in it, as the brand writes it. */
export const brandWords = (text: string): string => brandText(text, current)

/** For tests: set the brand without a folder. */
export function setBrandForTest(brand: ResolvedBrand | null): void {
	current = brand
	problems = []
}

/**
 * The names the computer-use guard treats as this app's own windows: the program's own names plus the
 * brand's, so the agent cannot drive a renamed window of the app it runs in. A name is never dropped.
 */
export function ownAppNamesWith(
	base: readonly string[],
	brand: ResolvedBrand | null = current,
): string[] {
	const names = [...base]
	if (brand) names.push(brand.productName, brand.shortName)
	return [...new Set(names.filter((n) => n.trim() !== ''))]
}

type DialogOptions = {
	title?: string
	message?: string
	detail?: string
	checkboxLabel?: string
	buttons?: string[]
	[key: string]: unknown
}

/** A message-box's words with the product name as the brand writes it. Non-text fields are kept as they are. */
export function brandDialogOptions<T extends DialogOptions>(
	options: T,
	brand: ResolvedBrand | null = current,
): T {
	if (!brand) return options
	const say = (text: string) => brandText(text, brand)
	const out: DialogOptions = { ...options }
	for (const key of ['title', 'message', 'detail', 'checkboxLabel'] as const) {
		const value = options[key]
		if (typeof value === 'string') out[key] = say(value)
	}
	if (Array.isArray(options.buttons)) out.buttons = options.buttons.map((b) => say(String(b)))
	return out as T
}

interface DialogApi {
	showMessageBox: (...args: any[]) => unknown
	showMessageBoxSync?: (...args: any[]) => unknown
	showErrorBox: (title: string, content: string) => void
}

/**
 * Every native dialog of the app says the brand's name. One funnel on the dialog module, so a dialog added
 * later, in any file, is covered without remembering to call anything. Nothing changes without a brand.
 */
export function brandNativeDialogs(dialog: DialogApi, brand: ResolvedBrand | null = current): void {
	if (!brand) return
	const box = dialog.showMessageBox.bind(dialog)
	// The window is an optional first argument: the options are the last object.
	const through = (args: any[]): any[] =>
		args.map((a, i) =>
			i === args.length - 1 && a && typeof a === 'object' && !('webContents' in a)
				? brandDialogOptions(a, brand)
				: a,
		)
	dialog.showMessageBox = (...args: any[]) => box(...through(args))
	if (dialog.showMessageBoxSync) {
		const sync = dialog.showMessageBoxSync.bind(dialog)
		dialog.showMessageBoxSync = (...args: any[]) => sync(...through(args))
	}
	const error = dialog.showErrorBox.bind(dialog)
	dialog.showErrorBox = (title, content) =>
		error(brandText(title, brand), brandText(content, brand))
}

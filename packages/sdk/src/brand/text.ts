/**
 * What a brand pack changes in words, with nothing from Node: the Desktop renderer imports this file
 * through `@namzu/sdk/brand/text`.
 */

/** The brand as a screen needs it: plain data, safe to hand across a process boundary. */
export interface BrandImage {
	readonly mime: 'image/svg+xml' | 'image/png'
	/** A `data:` URL; the pack's file is never fetched at run time. */
	readonly dataUrl: string
	readonly width?: number
	readonly height?: number
}

export type BrandTrust = 'signed' | 'unverified'
export type BrandSource = 'pack' | 'policy' | 'local'

export interface ResolvedBrand {
	readonly productName: string
	readonly shortName: string
	readonly agentName: string
	/** Who the brand belongs to: "Branded by <tenant>". */
	readonly tenant: string
	readonly accent?: string
	/** Black or white, whichever reads better on the accent. */
	readonly accentText?: '#000000' | '#ffffff'
	readonly aboutText?: string
	readonly supportUrl?: string
	readonly legalFooter?: string
	readonly wordmark?: BrandImage
	readonly logo?: BrandImage
	readonly trust: BrandTrust
	/** The party that vouches for a signed pack, as About words it. */
	readonly verifiedBy?: string
	readonly packId?: string
	readonly packVersion?: string
	readonly source: BrandSource
}

/** The name the product goes by when there is no brand. */
export const DEFAULT_PRODUCT_NAME = 'Namzu'

/** One source for the name a screen shows. */
export function brandName(brand: ResolvedBrand | null | undefined): string {
	return brand?.productName ?? DEFAULT_PRODUCT_NAME
}

/** The short name (sidebar, tray tooltip). */
export function brandShortName(brand: ResolvedBrand | null | undefined): string {
	return brand?.shortName ?? DEFAULT_PRODUCT_NAME
}

/** The name the agent uses for itself. */
export function brandAgentName(brand: ResolvedBrand | null | undefined): string {
	return brand?.agentName ?? DEFAULT_PRODUCT_NAME
}

/**
 * The word "Namzu" as a person reads it in a sentence: not a path (`.namzu`, `~/namzu`), a package
 * (`@namzu/cli`), a command (`namzu`, lowercase), an identifier (`namzu-ext`, `Namzu_x`) or part of a
 * longer word. A word that is a name in a URL or a file name stays as written.
 */
const NAME = /(?<![\w./\\@:~#-])Namzu(?![\w/\\@:-]|\.\w)/g
const UPPER = /(?<![\w./\\@:~#-])NAMZU(?![\w/\\@:-]|\.\w)/g

/** Rewrite the product name in a line of interface text; text without the name is returned as it is. */
export function brandText(text: string, brand: ResolvedBrand | null | undefined): string {
	if (!brand || brand.productName === DEFAULT_PRODUCT_NAME) return text
	if (!text.includes('Namzu') && !text.includes('NAMZU')) return text
	return text
		.replace(NAME, () => brand.productName)
		.replace(UPPER, () => brand.productName.toUpperCase())
}

/** Cut a name to a width for a narrow slot; the full name stays for a tooltip. */
export function truncateBrandName(name: string, max: number): string {
	const chars = Array.from(name)
	return chars.length <= max
		? name
		: `${chars
				.slice(0, Math.max(1, max - 1))
				.join('')
				.trimEnd()}…`
}

/** What About says about a brand: the line that cannot be hidden by a pack. */
export function brandAboutLines(brand: ResolvedBrand | null | undefined): string[] {
	if (!brand) return []
	const lines = [
		brand.trust === 'signed'
			? `Branded by ${brand.tenant} · verified by ${brand.verifiedBy ?? 'Cogitave'}`
			: 'Custom brand (not verified)',
	]
	lines.push(`Built on ${DEFAULT_PRODUCT_NAME}`)
	return lines
}

/** WCAG relative luminance of `#rrggbb`. */
export function luminance(hex: string): number {
	const channel = (i: number): number => {
		const v = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
		return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
	}
	return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2)
}

export function contrastRatio(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
	return (hi + 0.05) / (lo + 0.05)
}

/** The surfaces an accent has to stay readable on, light and dark. */
export const ACCENT_SURFACES = { light: '#ffffff', dark: '#121212' } as const
export const ACCENT_MIN_CONTRAST = 3

/** The text colour for a button painted with the accent. */
export function accentTextFor(accent: string): '#000000' | '#ffffff' {
	return contrastRatio(accent, '#ffffff') >= contrastRatio(accent, '#000000')
		? '#ffffff'
		: '#000000'
}

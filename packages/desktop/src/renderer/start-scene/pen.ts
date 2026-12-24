/** What a scene is handed to draw with. The stage (`stage.ts`) makes all of it. */

export interface Pen {
	c: CanvasRenderingContext2D
	line(d: Path2D | string, a?: number, lw?: number, col?: string): void
	fill(d: Path2D | string, a?: number, col?: string): void
	box(x: number, y: number, w: number, h: number, a?: number, col?: string): void
	/** The three points of the family's signature, k their scale. */
	three(x: number, y: number, k: number, a?: number, col?: string): void
	clear(): void
}

/** The landscape along the bottom, drawn in a 1000 by `units` box. */
export interface GroundPen extends Pen {
	path(d: string): Path2D
	etch(d: string, a?: number, lw?: number, col?: string): void
	tint(d: string, a?: number, col?: string): void
	ease: number
	edge: number
}

/** The measures a scene composes with, from the pane's size and where the words are. */
export interface Measures {
	/** The width the scene is composed over: the pane's, or that of the first screens in a row. */
	W: number
	H: number
	/** Where this pane begins in `W`, and how wide it is. */
	origin: number
	viewWidth: number
	u: number
	s: number
	/** How deep the landscape at the bottom may be. */
	B: number
	top: number
	sky: number
	detail: number
	header: number
	safe: { left: number; right: number; upper: number; lower: number }
	/** 0 where words are, 1 where the scene is free; the marks die away in an arc round the column. */
	fade(x: number, y: number, r?: number): number
}

export interface Place extends Measures {
	D: number
	hair: number
	dark: boolean
	paper: string
	ink: string
	light: string
	wash: string
	/** How faint a `glass` scene's canvases are laid. */
	opacity: number
	R(i: number, k?: number): number
	/** A spread of places across the pane, no two near each other. */
	X(i: number): number
	inView(x: number, width: number): boolean
	/** A canvas over one part of the pane, drawn in pane coordinates. */
	layer(x: number, y: number, w: number, h: number, alpha?: number, opaque?: boolean): Pen
	/** A layer painted once, while the scene is created. */
	plate(x: number, y: number, w: number, h: number, alpha?: number): Pen
	ground(units: number, alpha?: number): GroundPen
	/** Run the far tips of an `ink` scene's ground out into the room under the ideas. */
	soften(pen: GroundPen): void
}

export type Draw = (t: number) => void

export interface Scene {
	/**
	 * How the marks are laid. `glass`: each canvas is faint as a whole and its marks are full.
	 * `ink`: each mark is faint, and everything that stands still is softened round the words.
	 */
	look: 'glass' | 'ink'
	/** Pictures a second, at most 30. */
	fps: number
	/** The moment of the one picture shown when motion is reduced. */
	still: number
	seed: number
	/** How much higher the landscape rises where the words leave wide sides. */
	sideLift?: number
	create(p: Place): Draw | undefined
}

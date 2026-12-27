/**
 * A list a flow owns: the app draws it with the shared chooser and hands back what was chosen. The
 * flow says what each value means, so a new screen needs no branch of its own in the app.
 */

import type { ChoicePickerOption } from './ChoicePicker.js'

export interface Panel {
	readonly title: string
	readonly notice?: string
	readonly values: readonly string[]
	readonly options: readonly ChoicePickerOption[]
	/** Typing filters the rows. */
	readonly searchable?: boolean
	readonly hints?: readonly { readonly text: string; readonly rank: number }[]
	readonly choose: (value: string) => void
	/** What Esc returns to; the screen closes without it. */
	readonly back?: () => void
}

export interface PanelHost {
	/** Put a line in the transcript. */
	readonly say: (text: string) => void
	/** Draw a panel with `selected` highlighted, or close what is drawn. */
	readonly show: (panel: Panel | null, selected?: number) => void
	/** Ask for one line of text; `cancel` runs on Esc. */
	readonly ask: (question: {
		readonly title: string
		readonly placeholder: string
		readonly initial?: string
		readonly answer: (value: string) => void
		readonly cancel: () => void
	}) => void
}

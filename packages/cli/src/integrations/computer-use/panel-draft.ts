/** The task history contains only this label. The literal stays on the
 * account-bound input channel until the local provider issues type_text. */
export const draftPrompt = 'Type the draft in the focused text field without sending.'

export type FieldDraft = { readonly app: string; readonly text: string; readonly stamp?: string }

export function fieldDraft(value: unknown): FieldDraft | undefined {
	if (
		!value ||
		typeof value !== 'object' ||
		Array.isArray(value) ||
		Object.keys(value).length !== ('stamp' in value ? 3 : 2)
	)
		return
	const { app, text, stamp } = value as Record<string, unknown>
	if (
		('stamp' in value && (typeof stamp !== 'string' || !/^[0-9a-f]{64}$/u.test(stamp))) ||
		typeof app !== 'string' ||
		app.trim() !== app ||
		!/^\p{L}[\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(app) ||
		/^terminal(?:\.app)?$/iu.test(app) ||
		typeof text !== 'string' ||
		!text.trim() ||
		text.length > 240 ||
		/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|[^\P{Zs} ]/u.test(text)
	)
		return
	return { app, text, ...(typeof stamp === 'string' ? { stamp } : {}) }
}

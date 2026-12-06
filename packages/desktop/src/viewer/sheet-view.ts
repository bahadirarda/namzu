import { type Book, cutNote } from './sheet-data.js'

/**
 * Draws a workbook with a read-only grid: sheet tabs along the bottom, a name box and a formula
 * bar for the selected cell, column letters and row numbers. The grid only draws the cells in view,
 * so a large sheet stays light. Loaded on first use, so a page that shows a PDF never pays for it.
 */
export async function showGrid(host: HTMLElement, book: Book, dark: boolean): Promise<string> {
	const stage = document.createElement('div')
	stage.className = 'sheet-stage'
	const note = document.createElement('div')
	note.className = 'note'
	const text = cutNote(book.cuts)
	note.textContent = text
	note.hidden = text === ''
	host.replaceChildren(stage, note)

	const [{ createUniver, LocaleType, mergeLocales }, { UniverSheetsCorePreset }, english] =
		await Promise.all([
			import('@univerjs/presets'),
			import('@univerjs/preset-sheets-core'),
			import('@univerjs/preset-sheets-core/locales/en-US'),
			import('@univerjs/preset-sheets-core/lib/index.css'),
		])
	const { univerAPI } = createUniver({
		locale: LocaleType.EN_US,
		locales: { [LocaleType.EN_US]: mergeLocales(english.default) },
		darkMode: dark,
		presets: [
			UniverSheetsCorePreset({
				container: stage,
				toolbar: false,
				contextMenu: false,
				formulaBar: true,
				// The grid is read-only: no button to add a sheet.
				footer: {
					sheetBar: true,
					statisticBar: false,
					menus: false,
					zoomSlider: false,
					addSheetButtonConfig: { show: false },
				} as { sheetBar: boolean },
				disableAutoFocus: true,
				sheets: { disableForceStringMark: true, enableFillHandle: false },
			}),
		],
	})
	univerAPI.createWorkbook(
		book.workbook as unknown as Parameters<typeof univerAPI.createWorkbook>[0],
	)
	univerAPI.getActiveWorkbook()?.setEditable(false)
	const count = book.workbook.sheetOrder.length
	if (count > 1) return `${count} sheets`
	const only = book.cuts[0]
	const rows = only?.rows ?? 0
	return `${rows.toLocaleString('en-US')} ${rows === 1 ? 'row' : 'rows'}`
}

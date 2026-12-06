import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DOMParser } from '@xmldom/xmldom'
import { describe, expect, it } from 'vitest'
import { chartRect } from './chart-layout.js'
import { MAX_TOTAL_POINTS, parseRange, spendPoints } from './chart-reader.js'
import { DARK, LIGHT, niceScale, renderChartSvg, textWidth } from './chart-svg.js'
import { type SheetChart, emptySheet } from './sheet-data.js'
import { readXlsx } from './xlsx-reader.js'
import type { XmlParser } from './xml.js'

const parse: XmlParser = (text) =>
	new DOMParser().parseFromString(text, 'text/xml') as unknown as Document
const file = (name: string) =>
	new Uint8Array(
		readFileSync(fileURLToPath(new URL(`./__fixtures__/sheets/${name}`, import.meta.url))),
	)

async function chartsOf(name: string): Promise<SheetChart[]> {
	const book = await readXlsx(file(name), parse)
	return book.charts?.[book.workbook.sheetOrder[0] as string] ?? []
}

describe('charts in a workbook', () => {
	it('finds column, line and pie charts with anchors, titles and values from the cells', async () => {
		const charts = await chartsOf('charts-kapanis.xlsx')
		expect(charts).toHaveLength(3)
		const [column, line, pie] = charts as SheetChart[]
		expect(column?.anchor.from).toMatchObject({ col: 4, row: 1 })
		expect(column?.anchor.to).toMatchObject({ col: 11, row: 16 })
		expect(column?.model.title).toBe('Aylık Satış ve Maliyet')
		expect(column?.model.xTitle).toBe('Ay')
		expect(column?.model.yTitle).toBe('Tutar (₺)')
		expect(column?.model.categories).toEqual(['Ocak', 'Şubat', 'Mart', 'Nisan'])
		expect(column?.model.series.map((s) => [s.name, s.color])).toEqual([
			['Satış', '#2F5597'],
			['Maliyet', '#ED7D31'],
		])
		expect(column?.model.series[0]?.values).toEqual([120, 150, 170, 160])
		expect(column?.model.legend).toBe('b')
		expect(line?.model.series[0]).toMatchObject({ kind: 'line', values: [120, 150, 170, 160] })
		expect(line?.model.title).toBe('Satış Eğilimi')
		expect(pie?.model.type).toBe('pie')
		expect(pie?.model.title).toBe('Şubat Dağılımı')
		expect(pie?.model.legend).toBe('r')
	})

	it('reads bar, area, scatter, doughnut and marks radar as not drawn', async () => {
		const [bar, area, scatter, doughnut, radar] = await chartsOf('charts-more.xlsx')
		expect(bar?.model).toMatchObject({ horizontal: true })
		expect(bar?.model.series[0]?.stack).toBe('stacked')
		expect(area?.model.series[0]?.kind).toBe('area')
		expect(scatter?.model.series[0]).toMatchObject({
			kind: 'scatter',
			xs: [120, 150, 170, 160],
			values: [80, 95, 110, 100],
			line: true,
		})
		expect(doughnut?.model).toMatchObject({ type: 'pie', hole: 55 })
		expect(radar?.model).toMatchObject({ type: 'unsupported', unsupportedKind: 'radar' })
	})

	it('a workbook without charts reports none', async () => {
		const book = await readXlsx(file('f1-prefixed.xlsx'), parse)
		expect(Object.keys(book.charts ?? {})).toHaveLength(0)
		expect(book.chartNote).toBe('')
	})
})

describe('chart positions', () => {
	it('puts a chart at its cells using the sheet column widths and row heights', () => {
		const sheet = emptySheet('s', 'S')
		sheet.columnData[1] = { w: 200 }
		sheet.rowData[0] = { h: 40 }
		const rect = chartRect(sheet, {
			from: { col: 2, row: 1, colOff: 9525 * 5, rowOff: 0 },
			to: { col: 4, row: 3, colOff: 0, rowOff: 0 },
		})
		expect(rect.left).toBe(88 + 200 + 5)
		expect(rect.top).toBe(40 + 0)
		expect(rect.width).toBe(88 * 2 - 5)
		expect(rect.height).toBe(48)
	})

	it('uses the size of a one-cell anchor and skips hidden columns', () => {
		const sheet = emptySheet('s', 'S')
		sheet.columnData[0] = { hd: 1 }
		const rect = chartRect(sheet, {
			from: { col: 1, row: 0, colOff: 0, rowOff: 0 },
			size: { cx: 9525 * 300, cy: 9525 * 200 },
		})
		expect(rect).toEqual({ left: 0, top: 0, width: 300, height: 200 })
	})
})

describe('chart drawing', () => {
	it('draws every kind with its title, legend and axis titles in the sheet language', async () => {
		const all = [
			...(await chartsOf('charts-kapanis.xlsx')),
			...(await chartsOf('charts-more.xlsx')),
		]
		for (const chart of all) {
			const svg = renderChartSvg(chart.model, 480, 300, LIGHT)
			expect(svg.startsWith('<svg')).toBe(true)
			expect(() => parse(svg)).not.toThrow()
			if (chart.model.title) expect(svg).toContain(chart.model.title)
		}
		const column = renderChartSvg(
			(await chartsOf('charts-kapanis.xlsx'))[0]?.model as never,
			480,
			300,
		)
		expect(column).toContain('Tutar (₺)')
		expect(column).toContain('Maliyet')
		expect(column).toContain('#2F5597')
		expect((column.match(/<rect /g) ?? []).length).toBeGreaterThan(8)
	})

	it('draws a plain box with the title for a kind it does not draw', async () => {
		const radar = (await chartsOf('charts-more.xlsx'))[4] as SheetChart
		const svg = renderChartSvg(radar.model, 300, 200, DARK)
		expect(svg).toContain('Radar')
		expect(svg).toContain('This chart type is not drawn here')
	})

	it('escapes text from the file', () => {
		const svg = renderChartSvg(
			{
				type: 'unsupported',
				title: '<script>"&',
				horizontal: false,
				categories: [],
				series: [],
				gap: 150,
				gridlines: false,
				reverseCategories: false,
			},
			300,
			200,
		)
		expect(svg).not.toContain('<script>')
		expect(svg).toContain('&lt;script&gt;')
	})

	it('draws a scatter chart with very many points and drops control characters', () => {
		const n = 300_000
		const big = Array.from({ length: n }, (_, i) => i)
		const svg = renderChartSvg(
			{
				type: 'plot',
				title: 'A\u0001B',
				horizontal: false,
				categories: [],
				series: [{ name: 's', kind: 'scatter', values: big, xs: big, marker: false, line: true }],
				gap: 150,
				gridlines: false,
				reverseCategories: false,
			},
			300,
			200,
		)
		expect(svg).toContain('>AB<')
		expect(() => parse(svg)).not.toThrow()
	})

	it('shares one point budget across the charts of a workbook', () => {
		const make = (count: number) => ({
			type: 'plot' as const,
			horizontal: false,
			categories: Array.from({ length: count }, () => 'c'),
			series: [
				{
					name: 's',
					kind: 'line' as const,
					values: Array.from({ length: count }, () => 1),
					marker: false,
					line: true,
				},
			],
			gap: 150,
			gridlines: false,
			reverseCategories: false,
		})
		const budget = { left: 7 }
		const first = make(5)
		const second = make(5)
		spendPoints(first, budget)
		spendPoints(second, budget)
		expect(first.series[0]?.values).toHaveLength(5)
		expect(second.series[0]?.values).toHaveLength(2)
		expect(second.categories).toHaveLength(2)
		expect(MAX_TOTAL_POINTS).toBeGreaterThan(0)
	})

	it('has round scales and sensible widths', () => {
		expect(niceScale(0, 170).ticks).toEqual([0, 50, 100, 150, 200])
		expect(textWidth('abc', 10)).toBeLessThan(textWidth('日本語', 10))
	})
})

describe('ranges', () => {
	it('reads quoted names with unicode and escaped apostrophes', () => {
		expect(parseRange("'Kapanış'!$B$2:$B$5")).toEqual({
			sheet: 'Kapanış',
			r1: 1,
			c1: 1,
			r2: 4,
			c2: 1,
		})
		expect(parseRange("'O''Brien'!A1")).toMatchObject({ sheet: "O'Brien", r1: 0, c1: 0 })
		expect(parseRange('Sheet1!$A$1:$C$1')).toMatchObject({ sheet: 'Sheet1', c2: 2 })
		expect(parseRange('nonsense')).toBeUndefined()
	})
})

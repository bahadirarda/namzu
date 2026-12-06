import fs from 'node:fs'
import JSZip from 'jszip'
/** Writes the chart workbooks the viewer tests open: node make-charts.mjs */
const out = new URL('./sheets/', import.meta.url).pathname
const NS =
	'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const SHEET = 'Kapanış'
const rows = [
	['Ay', 'Satış', 'Maliyet'],
	['Ocak', 120, 80],
	['Şubat', 150, 95],
	['Mart', 170, 110],
	['Nisan', 160, 100],
]
const cell = (r, c, v) => {
	const ref = 'ABC'[c] + (r + 1)
	return typeof v === 'number'
		? `<c r="${ref}"><v>${v}</v></c>`
		: `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`
}
const ser = (idx, col, color, { scatter = false, cache = false } = {}) => {
	const name = rows[0][col === 'B' ? 1 : 2]
	const f = (r) => `'${SHEET}'!${r}`
	const nums = rows.slice(1).map((r) => r[col === 'B' ? 1 : 2])
	const numCache = cache
		? `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="4"/>${nums.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache>`
		: ''
	const x = scatter
		? `<c:xVal><c:numRef><c:f>${f('$B$2:$B$5')}</c:f></c:numRef></c:xVal><c:yVal><c:numRef><c:f>${f(`$${col}$2:$${col}$5`)}</c:f>${numCache}</c:numRef></c:yVal>`
		: `<c:cat><c:strRef><c:f>${f('$A$2:$A$5')}</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>${f(`$${col}$2:$${col}$5`)}</c:f>${numCache}</c:numRef></c:val>`
	return `<c:ser><c:idx val="${idx}"/><c:order val="${idx}"/><c:tx><c:strRef><c:f>${f(`$${col}$1`)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${name}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr>${x}</c:ser>`
}
const title = (t) =>
	`<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>${t}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
const axes = (xt, yt, xpos = 'b', ypos = 'l', xkind = 'catAx') =>
	`<c:${xkind}><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${xpos}"/>${xt ? title(xt) : ''}<c:crossAx val="2"/></c:${xkind}><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${ypos}"/><c:majorGridlines/>${yt ? title(yt) : ''}<c:crossAx val="1"/></c:valAx>`
const ids = '<c:axId val="1"/><c:axId val="2"/>'
const wrap = (plot, t, legend = 'b') =>
	`<?xml version="1.0" encoding="UTF-8"?><c:chartSpace ${NS}><c:chart>${t ? title(t) : ''}<c:plotArea>${plot}</c:plotArea>${legend ? `<c:legend><c:legendPos val="${legend}"/></c:legend>` : ''}</c:chart></c:chartSpace>`
const two = (o) => ser(0, 'B', '2F5597', o) + ser(1, 'C', 'ED7D31', o)
const charts = {
	column: wrap(`<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${two({})}${ids}</c:barChart>${axes('Ay', 'Tutar (₺)')}`, 'Aylık Satış ve Maliyet'),
	line: wrap(`<c:lineChart><c:grouping val="standard"/>${ser(0, 'B', '2F5597', { cache: true })}<c:marker val="1"/>${ids}</c:lineChart>${axes('', '')}`, 'Satış Eğilimi'),
	pie: wrap(`<c:pieChart><c:varyColors val="1"/>${ser(0, 'B', '2F5597')}</c:pieChart>`, 'Şubat Dağılımı', 'r'),
	bar: wrap(`<c:barChart><c:barDir val="bar"/><c:grouping val="stacked"/>${two({})}${ids}</c:barChart>${axes('', '', 'l', 'b')}`, 'Yığılmış Çubuk'),
	area: wrap(`<c:areaChart><c:grouping val="standard"/>${two({})}${ids}</c:areaChart>${axes('', '')}`, 'Alan Grafiği'),
	scatter: wrap(`<c:scatterChart><c:scatterStyle val="lineMarker"/>${ser(0, 'C', 'C00000', { scatter: true })}${ids}</c:scatterChart>${axes('Satış', 'Maliyet', 'b', 'l', 'valAx')}`, 'Dağılım'),
	doughnut: wrap(`<c:doughnutChart><c:varyColors val="1"/>${ser(0, 'C', '2F5597')}<c:holeSize val="55"/></c:doughnutChart>`, 'Halka', 'r'),
	radar: wrap(`<c:radarChart><c:radarStyle val="standard"/>${two({})}${ids}</c:radarChart>${axes('', '')}`, 'Radar'),
}
const anchor = (i, c1, r1, c2, r2) =>
	`<xdr:twoCellAnchor><xdr:from><xdr:col>${c1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${r1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c2}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${r2}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 1}" name="Grafik ${i}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId${i}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`
async function build(file, placed) {
	const z = new JSZip()
	const ct = 'application/vnd.openxmlformats-officedocument'
	z.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${ct}.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="${ct}.drawing+xml"/>${placed.map((_, i) => `<Override PartName="/xl/charts/chart${i + 1}.xml" ContentType="${ct}.drawingml.chart+xml"/>`).join('')}</Types>`)
	z.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
	z.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="${SHEET}" sheetId="1" r:id="rId1"/></sheets></workbook>`)
	z.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`)
	z.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(i, c, v)).join('')}</row>`).join('')}</sheetData><drawing r:id="rId1"/></worksheet>`)
	z.file('xl/worksheets/_rels/sheet1.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`)
	z.file('xl/drawings/drawing1.xml', `<?xml version="1.0" encoding="UTF-8"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}">${placed.map((p, i) => anchor(i + 1, ...p.at)).join('')}</xdr:wsDr>`)
	z.file('xl/drawings/_rels/drawing1.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${placed.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/chart" Target="../charts/chart${i + 1}.xml"/>`).join('')}</Relationships>`)
	placed.forEach((p, i) => z.file(`xl/charts/chart${i + 1}.xml`, charts[p.kind]))
	fs.writeFileSync(out + file, await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
}
await build('charts-kapanis.xlsx', [
	{ kind: 'column', at: [4, 1, 11, 16] },
	{ kind: 'line', at: [0, 18, 5, 34] },
	{ kind: 'pie', at: [6, 18, 12, 34] },
])
await build('charts-more.xlsx', [
	{ kind: 'bar', at: [4, 1, 10, 14] },
	{ kind: 'area', at: [11, 1, 17, 14] },
	{ kind: 'scatter', at: [0, 16, 5, 30] },
	{ kind: 'doughnut', at: [6, 16, 11, 30] },
	{ kind: 'radar', at: [12, 16, 17, 30] },
])

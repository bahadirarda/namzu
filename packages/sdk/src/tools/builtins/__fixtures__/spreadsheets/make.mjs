import JSZip from 'jszip'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as XLSX from '@e965/xlsx'
// Writes the spreadsheet fixtures next to this file: node make.mjs
// Foreign-looking workbooks (an x: prefix on every element, the strict namespace, formulas with and
// without cached values, parts a library would drop) and the old binary and OpenDocument formats.
const out = fileURLToPath(new URL('.', import.meta.url))
const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
const colName = i => { let s=''; i++; while(i>0){ const m=(i-1)%26; s=String.fromCharCode(65+m)+s; i=Math.floor((i-1)/26)} return s }
const NS_T = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const NS_S = 'http://purl.oclc.org/ooxml/spreadsheetml/main'
const REL_T = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const REL_S = 'http://purl.oclc.org/ooxml/officeDocument/relationships'

function build({ p = '', strict = false, sheets, styles, sst = [] }) {
  const ns = strict ? NS_S : NS_T, rel = strict ? REL_S : REL_T
  const z = new JSZip()
  const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    sheets.map((s,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`
  z.file('[Content_Types].xml', ct)
  z.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
  z.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('') +
    `<Relationship Id="rId${sheets.length+1}" Type="${rel}/styles" Target="styles.xml"/><Relationship Id="rId${sheets.length+2}" Type="${rel}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`)
  z.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><${p}workbook xmlns${p?':x':''}="${ns}" xmlns:r="${rel}"><${p}sheets>` +
    sheets.map((s,i)=>`<${p}sheet name="${esc(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('') + `</${p}sheets></${p}workbook>`)
  const rn = styles ? styles.replace(/<(\/?)(?=[a-zA-Z])/g, `<$1${p}`) : null
  z.file('xl/styles.xml', styles ? styles.replace('<styleSheet', `<styleSheet`) : '')
  z.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><${p}sst xmlns${p?':x':''}="${ns}" count="${sst.length}" uniqueCount="${sst.length}">` + sst.map(s=>`<${p}si><${p}t>${esc(s)}</${p}t></${p}si>`).join('') + `</${p}sst>`)
  sheets.forEach((s,i)=>{
    let x = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><${p}worksheet xmlns${p?':x':''}="${ns}">`
    if (s.pane) x += `<${p}sheetViews><${p}sheetView workbookViewId="0"><${p}pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></${p}sheetView></${p}sheetViews>`
    if (s.cols) x += `<${p}cols>` + s.cols.map((w,j)=>`<${p}col min="${j+1}" max="${j+1}" width="${w}" customWidth="1"/>`).join('') + `</${p}cols>`
    x += `<${p}sheetData>`
    s.rows.forEach((r,ri)=>{
      x += `<${p}row r="${ri+1}">`
      r.forEach((c,ci)=>{ if (c==null) return
        const ref = colName(ci)+(ri+1); const o = typeof c==='object'?c:{v:c}
        const st = o.s!=null?` s="${o.s}"`:''
        const f = o.f?`<${p}f>${esc(o.f)}</${p}f>`:''
        if (typeof o.v==='string') { if (o.str) x += `<${p}c r="${ref}"${st} t="str">${f}<${p}v>${esc(o.v)}</${p}v></${p}c>`; else x += `<${p}c r="${ref}"${st} t="s"><${p}v>${sst.indexOf(o.v)}</${p}v></${p}c>` }
        else if (o.v===undefined) x += `<${p}c r="${ref}"${st}>${f}</${p}c>`
        else if (o.d) x += `<${p}c r="${ref}"${st} t="d"><${p}v>${o.d}</${p}v></${p}c>`
        else x += `<${p}c r="${ref}"${st}>${f}<${p}v>${o.v}</${p}v></${p}c>`
      })
      x += `</${p}row>`
    })
    x += `</${p}sheetData>`
    if (s.merges) x += `<${p}mergeCells count="${s.merges.length}">` + s.merges.map(m=>`<${p}mergeCell ref="${m}"/>`).join('') + `</${p}mergeCells>`
    x += `</${p}worksheet>`
    z.file(`xl/worksheets/sheet${i+1}.xml`, x)
  })
  return z
}
const prefixStyles = (p, ns) => (xml) => xml
const stylesXml = (p='', ns=NS_T) => {
  const t = n => `${p}${n}`
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><${t('styleSheet')} xmlns${p?':x':''}="${ns}">` +
  `<${t('numFmts')} count="3"><${t('numFmt')} numFmtId="164" formatCode="#,##0.00 [$₺-41F]"/><${t('numFmt')} numFmtId="165" formatCode="dd.mm.yyyy"/><${t('numFmt')} numFmtId="166" formatCode="0.0%"/></${t('numFmts')}>` +
  `<${t('fonts')} count="3"><${t('font')}><${t('sz')} val="11"/><${t('name')} val="Calibri"/></${t('font')}><${t('font')}><${t('b')}/><${t('sz')} val="14"/><${t('color')} rgb="FFFFFFFF"/><${t('name')} val="Calibri"/></${t('font')}><${t('font')}><${t('i')}/><${t('sz')} val="11"/><${t('color')} rgb="FFC00000"/><${t('name')} val="Calibri"/></${t('font')}></${t('fonts')}>` +
  `<${t('fills')} count="4"><${t('fill')}><${t('patternFill')} patternType="none"/></${t('fill')}><${t('fill')}><${t('patternFill')} patternType="gray125"/></${t('fill')}><${t('fill')}><${t('patternFill')} patternType="solid"><${t('fgColor')} rgb="FF1F4E78"/><${t('bgColor')} indexed="64"/></${t('patternFill')}></${t('fill')}><${t('fill')}><${t('patternFill')} patternType="solid"><${t('fgColor')} rgb="FFFFF2CC"/><${t('bgColor')} indexed="64"/></${t('patternFill')}></${t('fill')}></${t('fills')}>` +
  `<${t('borders')} count="2"><${t('border')}><${t('left')}/><${t('right')}/><${t('top')}/><${t('bottom')}/><${t('diagonal')}/></${t('border')}><${t('border')}><${t('left')} style="thin"><${t('color')} rgb="FF000000"/></${t('left')}><${t('right')} style="thin"><${t('color')} rgb="FF000000"/></${t('right')}><${t('top')} style="thin"><${t('color')} rgb="FF000000"/></${t('top')}><${t('bottom')} style="double"><${t('color')} rgb="FFFF0000"/></${t('bottom')}><${t('diagonal')}/></${t('border')}></${t('borders')}>` +
  `<${t('cellStyleXfs')} count="1"><${t('xf')} numFmtId="0" fontId="0" fillId="0" borderId="0"/></${t('cellStyleXfs')}>` +
  `<${t('cellXfs')} count="7"><${t('xf')} numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` + // 0 default
  `<${t('xf')} numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><${t('alignment')} horizontal="center"/></${t('xf')}>` + // 1 title
  `<${t('xf')} numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>` + // 2 currency+border
  `<${t('xf')} numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` + // 3 date
  `<${t('xf')} numFmtId="166" fontId="2" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>` + // 4 pct red italic yellow
  `<${t('xf')} numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` + // 5 #,##0.00
  `<${t('xf')} numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>` + // 6 text styled
  `</${t('cellXfs')}></${t('styleSheet')}>`
}
async function save(name, z) { fs.writeFileSync(out+name, await z.generateAsync({type:'nodebuffer', compression:'DEFLATE'})) }

// 1 prefixed-element style
const tr = ['Ürün','Adet','Fiyat','Toplam']
await save('f1-prefixed.xlsx', build({ p:'x:', sheets:[{name:'Satışlar', cols:[20,10,12,14], rows:[[...tr],['Çay',3,{v:12.5,s:2},{v:37.5,f:'B2*C2',s:2}],['Şeker',2,{v:8,s:2},{v:16,f:'B3*C3',s:2}],[null,null,{v:'Toplam'},{v:53.5,f:'SUM(D2:D3)',s:2}]]}], styles:stylesXml('x:'), sst:[...tr,'Çay','Şeker','Toplam'] }))
// 2 Strict
await save('f2-strict.xlsx', build({ strict:true, sheets:[{name:'Strict', rows:[['İsim','Tarih','Değer'],['Ali',{d:'2024-03-05',s:3},{v:42.25,s:5}],['Zeynep',{d:'2024-12-31',s:3},{v:7,s:5}]]}], styles:stylesXml('',NS_S), sst:['İsim','Tarih','Değer','Ali','Zeynep'] }))
// 3 styled
const names = ['Genel Bütçe Özeti 2024 - Çeyrek Dönem Karşılaştırması','İstanbul Şube Satış Raporu (Detaylı)','Ankara Bölge Müdürlüğü Giderleri','Çalışan Maaş ve Yan Haklar Tablosu','Şirket İçi Transferler & Mahsuplar','Özet'] 
const hdr = ['Kalem','Tarih','Tutar (₺)','Oran','Not']
const sst3 = [...hdr,'Başlık: Şirketimizin Yıllık Raporu','Gıda','Kırtasiye','Ulaşım','Güneş enerjisi yatırımı','Öğle yemeği','Çığ']
const rows3 = [[{v:'Başlık: Şirketimizin Yıllık Raporu',s:1},{v:undefined,s:1},{v:undefined,s:1},{v:undefined,s:1},{v:undefined,s:1}], hdr.map(h=>({v:h,s:6})), ['Gıda',{v:45000,s:3},{v:12345.678,s:2},{v:0.1234,s:4},'Öğle yemeği'],['Kırtasiye',{v:45100,s:3},{v:999,s:2},{v:0.5,s:4},'Çığ'],['Ulaşım',{v:45200,s:3},{v:1500.5,s:2},{v:0.0125,s:4},'Güneş enerjisi yatırımı']]
const names31=['Genel Bütçe Özeti 2024 Çeyrek','İstanbul Şube Satış Raporu','Ankara Bölge Giderleri','Maaş ve Yan Haklar Tablosu','Transferler & Mahsuplar','Özet']
await save('f3-styled.xlsx', build({ sheets: names31.map((n,i)=>({name:n, pane:true, cols:[18,14,16,10,28], merges:['A1:E1'], rows:rows3})), styles:stylesXml(''), sst:sst3 }))
await save('f3b-styled-names-over31.xlsx', build({ sheets: names.map((n,i)=>({name:n, pane:true, cols:[18,14,16,10,28], merges:['A1:E1'], rows:rows3})), styles:stylesXml(''), sst:sst3 }))
// 4 formulas, with and without cached
const vs = ['Ad','Puan','Bölge','Kod','Karşılık','Ankara','İzmir','Ali','Veli','Ayşe','A1','B2','C3','Toplam']
const data = [['Ad','Puan','Bölge'],['Ali',10,'Ankara'],['Veli',20,'İzmir'],['Ayşe',30,'Ankara']]
const F = (f,v,str)=> ({f, v, str}) 
const mkForm = (cached) => { const c=(f,v,str)=> cached? {f,v,str} : {f,v:undefined}; 
 return build({ sheets:[{name:'Veri', rows:data},{name:'Hesap', rows:[
  [c('SUM(Veri!B2:B4)',60)],[c('SUMIFS(Veri!B2:B4,Veri!C2:C4,"Ankara")',40)],[c('VLOOKUP("Veli",Veri!A2:C4,2,FALSE)',20)],[c('IF(A1>50,"Yüksek","Düşük")','Yüksek',true)],[c('IFERROR(1/0,"Hata")','Hata',true)],[c('AVERAGE(Veri!B2:B4)',20)],[c('ROUND(Veri!B2/3,2)',3.33)],[c('TEXT(1234.5,"#,##0.00")','1,234.50',true)],[c('DATE(2024,3,5)',45356)],[c('Veri!B3*2',40)],[c('_xlfn.CONCAT(Veri!A2,"-",Veri!C2)','Ali-Ankara',true)],[c('_xlfn.XLOOKUP("Ayşe",Veri!A2:A4,Veri!B2:B4)',30)]]}], styles:stylesXml(''), sst:['Ad','Puan','Bölge','Ali','Veli','Ayşe','Ankara','İzmir'] }) }
await save('f4a-formulas-cached.xlsx', mkForm(true)); await save('f4b-formulas-nocache.xlsx', mkForm(false))
// 6 xls / ods via SheetJS
{ const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Ad','Puan'],['Çay',3],['Şeker',{t:'n',v:5,f:'B2+2'}]]),'Sayfa1'); fs.writeFileSync(out+'f6.xls', XLSX.write(wb,{bookType:'biff8',type:'buffer'})); fs.writeFileSync(out+'f6.ods', XLSX.write(wb,{bookType:'ods',type:'buffer'})) }
// 7b XXE + entity expansion
{ const z = build({ sheets:[{name:'X', rows:[['x']]}], styles:stylesXml(''), sst:['x'] })
  const abs = '/namzu-test-file-that-does-not-exist.txt'
  z.file('xl/sharedStrings.xml', `<?xml version="1.0"?><!DOCTYPE sst [<!ENTITY xxe SYSTEM "file://${abs}"><!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;"><!ENTITY d "&c;&c;&c;&c;&c;&c;&c;&c;&c;&c;">]><sst xmlns="${NS_T}" count="2" uniqueCount="2"><si><t>&xxe;</t></si><si><t>&d;</t></si></sst>`)
  z.file('xl/worksheets/sheet1.xml', `<?xml version="1.0"?><worksheet xmlns="${NS_T}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData></worksheet>`)
  await save('f7b-xxe.xlsx', z) }
const R='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
// 8 a workbook with parts a library that rewrites the file would drop (drawing, chart, custom XML)
const z = await JSZip.loadAsync(fs.readFileSync(out+'f1-prefixed.xlsx'))
// add foreign parts: chart, drawing, custom xml, conditional formatting, data validation
let sh = await z.file('xl/worksheets/sheet1.xml').async('string')
sh = sh.replace('</x:worksheet>', `<x:conditionalFormatting sqref="B2:B3"><x:cfRule type="cellIs" priority="1" operator="greaterThan"><x:formula>2</x:formula></x:cfRule></x:conditionalFormatting><x:dataValidations count="1"><x:dataValidation type="list" sqref="A2:A3"><x:formula1>"Çay,Şeker"</x:formula1></x:dataValidation></x:dataValidations><x:drawing r:id="rId1" xmlns:r="${R}"/></x:worksheet>`)
z.file('xl/worksheets/sheet1.xml', sh)
z.file('xl/worksheets/_rels/sheet1.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`)
z.file('xl/drawings/drawing1.xml', `<?xml version="1.0"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"/>`)
z.file('xl/charts/chart1.xml', `<?xml version="1.0"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/>`)
z.file('customXml/item1.xml', `<?xml version="1.0"?><root>keep me</root>`)
z.file('docProps/app.xml', `<?xml version="1.0"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Foreign</Application></Properties>`)
let ct = await z.file('[Content_Types].xml').async('string'); ct = ct.replace('</Types>','<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>'); z.file('[Content_Types].xml', ct)
const buf = await z.generateAsync({type:'nodebuffer'}); fs.writeFileSync(out+'f8-foreign-parts.xlsx', buf)
console.log(fs.readdirSync(out).map(f=>f+' '+fs.statSync(out+f).size).join('\n'))

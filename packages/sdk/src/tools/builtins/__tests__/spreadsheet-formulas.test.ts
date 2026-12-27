import * as XLSX from '@e965/xlsx'
import { describe, expect, it } from 'vitest'
import { readSpreadsheet } from '../spreadsheet-read.js'

/** `=…` is a formula with no stored value, `#…` a stored error, an object a cell as given. */
type Content = number | string | boolean | XLSX.CellObject

/** What a formula cell should read as when no value can be told. */
const NONE = 'not worked out'

function cellOf(content: Content): XLSX.CellObject {
	if (typeof content === 'object') return content
	if (typeof content === 'number') return { t: 'n', v: content }
	if (typeof content === 'boolean') return { t: 'b', v: content }
	if (content.startsWith('=')) return { t: 'z', f: content.slice(1) }
	if (content.startsWith('#')) return { t: 'e', v: content === '#N/A' ? 42 : 7 }
	return { t: 's', v: content }
}

async function read(
	sheets: Record<string, Record<string, Content>>,
	names: XLSX.DefinedName[] = [],
): Promise<(address: string) => unknown> {
	const book = XLSX.utils.book_new()
	for (const [name, cells] of Object.entries(sheets)) {
		const sheet: XLSX.WorkSheet = {}
		let rows = 0
		let columns = 0
		for (const [address, content] of Object.entries(cells)) {
			sheet[address] = cellOf(content)
			const at = XLSX.utils.decode_cell(address)
			rows = Math.max(rows, at.r)
			columns = Math.max(columns, at.c)
		}
		sheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows, c: columns } })
		XLSX.utils.book_append_sheet(book, sheet, name)
	}
	book.Workbook = { Names: names }
	const result = await readSpreadsheet(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }))
	/** The value at `B2` on the first sheet, or at `Sheet!B2`. */
	return (address) => {
		const [name, at] = address.includes('!')
			? address.split('!')
			: [result.sheets[0]?.name, address]
		const cell = result.sheets.find((s) => s.name === name)?.cells.find((c) => c.address === at)
		return cell?.notWorkedOut ? NONE : cell?.value
	}
}

/** Work each formula out on a first sheet of its own and compare them all at once. */
async function expectValues(
	data: Record<string, Record<string, Content>>,
	expected: [formula: Content, value: unknown][],
	names: XLSX.DefinedName[] = [],
): Promise<void> {
	const own = Object.fromEntries(expected.map(([formula], i) => [`A${i + 1}`, formula]))
	const at = await read({ Summary: own, ...data }, names)
	const shown = (formula: Content) => (typeof formula === 'object' ? `{${formula.f}}` : formula)
	expect(expected.map(([formula], i) => [shown(formula), at(`A${i + 1}`)])).toEqual(
		expected.map(([formula, value]) => [shown(formula), value]),
	)
}

describe('a formula that needs another with no stored value', () => {
	it('reads each cell from its own sheet after working out the one before', async () => {
		const at = await read({
			Summary: { A1: '=Data!B1+C1', C1: 5, A2: '=SUM(B2:B3)', B2: '=1+1', B3: '=2+2' },
			Data: { B1: '=D1*2', C1: 1000, D1: 1 },
		})
		expect(at('A1')).toBe(7)
		expect(at('A2')).toBe(6)
	})

	it('follows a chain over three sheets and one of thousands of cells', async () => {
		const chain: Record<string, Content> = { A5000: 1 }
		for (let row = 1; row < 5000; row++) chain[`A${row}`] = `=A${row + 1}+1`
		const at = await read({
			One: { A1: '=Two!A1+B1', B1: 1 },
			Two: { A1: '=Three!A1*2+B1', B1: 10 },
			Three: { A1: '=B1+1', B1: 100 },
			Long: chain,
		})
		expect(at('A1')).toBe(213)
		expect(at('Long!A1')).toBe(5000)
	})

	it('shows cells that refer to one another as an error, and no others', async () => {
		await expectValues({ Data: { A1: '=B1+1', B1: '=A1+1', C1: '=C1+1', D1: 5, E1: '=D1*2' } }, [
			['=Data!A1', '#REF!'],
			['=Data!B1+1', '#REF!'],
			['=Data!C1', '#REF!'],
			['=SUM(Data!C1:E1)', '#REF!'],
			['=Data!E1', 10],
		])
	})
})

describe('a range beside an operator', () => {
	const data = { Data: { A1: 'x', A2: 'y', A3: 'z', B1: 10, B2: 20, B3: 30 } }

	it('is taken cell by cell where a spreadsheet takes it so', async () => {
		await expectValues(data, [
			['=SUMPRODUCT((Data!A1:A3="y")*Data!B1:B3)', 20],
			['=SUMPRODUCT(Data!B1:B3*Data!B1:B3)', 1400],
			['=SUMPRODUCT(--(Data!B1:B3>15))', 2],
			['=SUMPRODUCT((Data!B:B>15)*Data!B:B)', 50],
			['=SUMPRODUCT(-Data!B1:B3)', -60],
			['=SUM({1,2}*2)', 6],
			[{ t: 'z', f: 'SUM(Data!B1:B3*2)', F: 'A7' }, 120],
		])
	})

	it('gives no value, and no number, anywhere else', async () => {
		await expectValues(data, [
			['=SUM(Data!B1:B3*2)', NONE],
			['=Data!B1:B3', NONE],
			['=ABS(Data!B1:B3)', NONE],
			['=SUMPRODUCT((Data!B:B="")*1)', NONE],
			// And what reads such a cell has none either.
			['=A1+1', NONE],
			['=SUM(A1:A2)', NONE],
			['=IFERROR(A1,0)', NONE],
		])
	})
})

describe('what a formula reads', () => {
	it('passes an error on instead of adding up without it', async () => {
		await expectValues({ Data: { A1: '=1/0', A2: 2, A3: 3, B1: '#N/A' } }, [
			['=SUM(Data!A1:A3)', '#DIV/0!'],
			['=AVERAGE(Data!A1:A3)', '#DIV/0!'],
			['=Data!A1+1', '#DIV/0!'],
			['=Data!A1&"x"', '#DIV/0!'],
			['=SUMPRODUCT(Data!A1:A3,Data!A1:A3)', '#DIV/0!'],
			['=Data!B1', '#N/A'],
			['=IFNA(Data!B1,4)', 4],
			['=IFERROR(SUM(Data!A1:A3),9)', 9],
			['=COUNT(Data!A1:A3)', 2],
			['=SUMIF(Data!A1:A3,">0")', 5],
			['=Missing!A1+5', '#REF!'],
		])
	})

	it('compares text without regard to case and takes an empty cell for empty text', async () => {
		await expectValues({ Data: { A1: 'Apple', A2: 'banana', A3: 'APPLE', B1: 1, B2: 2, B3: 4 } }, [
			['=Data!A1="apple"', true],
			['=IF(Data!C1="","none",1)', 'none'],
			['=SUMIF(Data!A1:A3,"apple",Data!B1:B3)', 5],
			['=SUMIFS(Data!B1:B3,Data!A1:A3,"apple")', 5],
			['=COUNTIF(Data!A1:A3,"a*")', 2],
			['=VLOOKUP("APPLE",Data!A1:B3,2,FALSE)', 1],
			['=0.1+0.2=0.3', true],
		])
	})

	it('counts no number for a wildcard', async () => {
		await expectValues({ Data: { A1: 'x', A2: 5, A3: true, A4: 'y' } }, [
			['=COUNTIF(Data!A1:A5,"*")', 2],
			['=COUNTIF(Data!A:A,"*")', 2],
			['=COUNTIFS(Data!A1:A5,"?")', 2],
			['=COUNTIF(Data!A1:A5,"<>*")', 3],
		])
	})

	it('gives no value for a function it does not have, nor for a name it cannot follow', async () => {
		await expectValues(
			{ Data: { A1: 10, A2: 20, B1: 2 }, Other: { A1: 7 } },
			[
				['=SUBTOTAL(9,Data!A1:A2)', NONE],
				['=IFERROR(NOTAFUNCTION(1),0)', NONE],
				['=Table1[Total]', NONE],
				// A name of up to three letters read as a column, and the formula as 0.
				['=Tax*2', 4],
				['=Fee*2', NONE],
				['=abc+1', '#NAME?'],
				['=SUM(Total)', 30],
				// A sheet written before a name does not move the name there.
				['=SUM(Other!Total)', NONE],
				['=SUM(INDEX(Data!A1:A2,1):INDEX(Data!A1:A2,2))', 30],
			],
			[
				{ Name: 'Tax', Ref: 'Data!$B$1' },
				{ Name: 'Fee', Ref: '0.18' },
				{ Name: 'Total', Ref: 'Data!$A$1:$A$2' },
			],
		)
	})

	it('steps through months, weeks and multiples as a calendar does', async () => {
		await expectValues({}, [
			['=EDATE(DATE(2024,1,31),1)-DATE(2024,2,29)', 0],
			['=ISOWEEKNUM(DATE(2021,1,3))', 53],
			['=WORKDAY(DATE(2024,3,8),-1)-DATE(2024,3,7)', 0],
			['=FLOOR(0.3,0.1)', 0.3],
			['=CEILING(2.1,0.7)', 2.1],
			['=ROUND(1.005,2)', 1.01],
			['=YEAR(B9)', NONE],
		])
	})
})

describe('text beside text', () => {
	const data = { Data: { A1: 'Sila', A2: 'Sıla', B1: 10, B2: 20 } }

	it('keeps the dotted and the dotless i apart, as SUMIF does', async () => {
		await expectValues(data, [
			['=VLOOKUP("Sıla",Data!A1:B2,2,FALSE)', 20],
			['=INDEX(Data!B1:B2,MATCH("Sıla",Data!A1:A2,0))', 20],
			['=XLOOKUP("Sıla",Data!A1:A2,Data!B1:B2)', 20],
			['=SUMPRODUCT((Data!A1:A2="Sıla")*Data!B1:B2)', 20],
			['=IF("kir"<>"kır","two","one")', 'two'],
			['="SILA"="sila"', true],
		])
	})

	it('orders it only where every collation orders it alike', async () => {
		await expectValues({ Data: { A1: 'Ahmet', A2: 'Çağla', A3: 'Zeki' } }, [
			['="_a"<"a"', true],
			['="a 1"<"a1"', true],
			['="A-10"<"A-20"', true],
			['="ab"<"abc"', true],
			['="Çanta"<"Çatal"', true],
			['="Çanta"<"Defter"', NONE],
			['="co-op"<"coop"', NONE],
			['=COUNTIF(Data!A1:A3,"<D")', NONE],
			// Being equal or not is told for any text.
			['="Çanta"<>"Canta"', true],
		])
	})

	it('matches a pattern of many stars without going back over the text for each', async () => {
		// As a backtracking pattern this ran far past the test's own timeout, which catches it.
		await expectValues({ Data: { A1: 'a'.repeat(200) } }, [
			['=COUNTIF(Data!A1:A1,"*a*a*a*a*a*b")', 0],
			['=COUNTIF(Data!A1:A1,"*a*a*a*a*a*")', 1],
			['=SEARCH("a?a*a",Data!A1,3)', 3],
			['=SEARCH("*b",Data!A1)', '#VALUE!'],
		])
	})
})

describe('numbers at the edge of what a sheet keeps', () => {
	it('keeps the difference of two 15-digit numbers', async () => {
		await expectValues({}, [
			['=123456789012345-123456789012344', 1],
			['=100000000000001-100000000000000', 1],
			['=1.1-1-0.1', 0],
			['=MOD(999999999999999,2)', 1],
			['=MOD(-7,3)', 2],
		])
	})

	it('gives a spreadsheet its errors and limits at zero and past a day', async () => {
		await expectValues({}, [
			['=0^0', '#NUM!'],
			['=POWER(0,0)', '#NUM!'],
			['=0^-1', '#DIV/0!'],
			['=TIME(25,0,0)-TIME(1,0,0)', 0],
			['=REPT("a",2.9)', 'aa'],
			['=0.0000001&""', NONE],
			['=VALUE(B9)', NONE],
			['=CHAR(128)', NONE],
			['=CODE("€")', NONE],
			['=PROPER("2-way STREET")', '2-Way Street'],
			['=PROPER("ÇAĞRI bey")', NONE],
		])
	})

	it('gives text functions the digits a sheet shows', async () => {
		await expectValues({}, [
			['=LEN(0.1+0.2)', 3],
			['=RIGHT(4.35*100,3)', '435'],
			['=LEN(1/3)', 17],
			['=EXACT(0.1+0.2,0.3)', true],
			['=LEFT(1/3,4)', '0.33'],
			['=FIND("3",0.1+0.2)', 3],
			['=REPT(0.1+0.2,2)', '0.30.3'],
		])
	})
})

describe('what stands for more than one value', () => {
	const data = {
		Data: { A1: 'x', A2: 'y', A3: 'z', A4: 'x', B1: 10, B2: 20, B3: 30, B4: 20, D1: 'x', D2: 'y' },
	}

	it('gives no total for several criteria at once in SUMIF and AVERAGEIF', async () => {
		await expectValues(data, [
			['=SUM(SUMIF(Data!A1:A4,{"x","y"},Data!B1:B4))', NONE],
			['=SUMPRODUCT(SUMIF(Data!A1:A4,Data!D1:D2,Data!B1:B4))', NONE],
			['=AVERAGEIF(Data!A1:A4,{"x","y"},Data!B1:B4)', NONE],
			['=SUMIF(Data!A1:A4,Data!D1,Data!B1:B4)', 30],
		])
	})

	it('gives no single row or column for a range of several', async () => {
		await expectValues(data, [
			['=SUMPRODUCT((MOD(ROW(Data!B1:B4),2)=0)*Data!B1:B4)', NONE],
			['=SUMPRODUCT(--(MOD(ROW(Data!B1:B4),2)=0),Data!B1:B4)', NONE],
			['=SUMPRODUCT(LARGE(Data!B1:B3,ROW(Data!A1:A2)))', NONE],
			['=COLUMN(Data!A1:C1)', NONE],
			['=COLUMN(abc)', NONE],
			['=ROWS({1,2,3})', NONE],
			['=ROW(Data!B3)+ROW(Data!A2:C2)+COLUMN(Data!B:B)+ROWS(Data!B1:B4)', 11],
		])
	})

	it('wants ranges of one shape for several criteria', async () => {
		await expectValues({ Data: { A1: 'x', B1: 1, C1: 'x', B2: 2, B3: 3, B4: 4 } }, [
			['=SUMIFS(Data!B1:B4,Data!A1:D1,"x")', '#VALUE!'],
			['=COUNTIFS(Data!B1:B4,">0",Data!A1:D1,"x")', '#VALUE!'],
		])
	})

	it('shows no sum where the cells past the last used one are errors', async () => {
		await expectValues({ Data: { A1: 10, A2: 20, B1: 2, B2: 5 } }, [
			['=SUMPRODUCT(Data!A:A/Data!B:B)', NONE],
			[{ t: 'z', f: 'SUM(Data!A:A/Data!B:B)', F: 'A2' }, NONE],
		])
	})
})

describe('what the locale decides', () => {
	const data = { Data: { A1: '05.03.2024', A2: '2024-03-05', A3: '2024-03-05 10:11' } }

	it('reads a date from text only where it is written year first', async () => {
		await expectValues(data, [
			['=MONTH(Data!A1)', NONE],
			['=DATEVALUE(Data!A1)', NONE],
			['=YEAR("15.03.2024")', NONE],
			['=DAYS(Data!A2,Data!A1)', NONE],
			['=DATEDIF(Data!A1,Data!A2,"d")', NONE],
			['=YEARFRAC(Data!A1,Data!A2)', NONE],
			['=DATEVALUE("2024-02-30")', NONE],
			['=MONTH(Data!A2)', 3],
			['=DATEVALUE(Data!A2)', 45356],
			['=DAY(Data!A3)', 5],
			['=DATEDIF(Data!A2,DATE(2024,3,9),"d")', 4],
		])
	})

	it('writes a number in a format only as a spreadsheet would', async () => {
		await expectValues(data, [
			['=TEXT(1.005,"0.00")', '1.01'],
			['=TEXT(-2.5,"0")', '-3'],
			['=TEXT(0.12345,"0.00%")', '12.35%'],
			['=TEXT(1234.5,"#,##0")', '1,235'],
			['=TEXT(1005000,"0.00,,")', '1.01'],
			['=TEXT(100500,"0.00E+00")', '1.01E+05'],
			['=TEXT(0,"0.00E+00")', '0.00E+00'],
			['=TEXT(45356,"dd.mm.yyyy")', '05.03.2024'],
			['=TEXT(5,"0 \\k\\g")', '5 kg'],
			['=TEXT(45356,"gg.aa.yyyy")', NONE],
			['=TEXT(45356,"[$-41F]mmmm")', NONE],
			['=TEXT("5","0.00")', NONE],
			['=TEXT(5,"0.00 TL")', NONE],
		])
	})
})

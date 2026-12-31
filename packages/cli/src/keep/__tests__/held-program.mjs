/**
 * Stands in for the terminal program a holder runs: raw input, modes switched on, a line for what
 * it is sent and for each new size. It tells the test what happens to it over a local connection,
 * which closes when it is gone.
 */
import { connect } from 'node:net'

const control = connect(Number(process.env.KEEP_TEST_PORT), '127.0.0.1')
const tell = (event, more = {}) => control.write(`${JSON.stringify({ event, ...more })}\n`)
const size = () => ({ cols: process.stdout.columns, rows: process.stdout.rows })
const leave = (code) => control.end(() => process.exit(code))
// The test asks for a terminal query here when it must not come from a viewer's key.
control.on('data', () => process.stdout.write('\x1b[6n'))

process.stdout.on('error', () => {})
// Made now: Node opens a stream on the terminal when it is first asked for, and asking after the
// terminal has hung up does not return on macOS.
process.stderr.on('error', () => {})
process.stdin.on('error', () => {})
process.on('SIGHUP', () => {
	tell('hangup')
	if (process.env.KEEP_TEST_IGNORE_HANGUP !== '1') leave(0)
})
process.stdout.on('resize', () => {
	tell('size', size())
	process.stdout.write(`SIZE ${size().cols}x${size().rows}\r\n`)
	// Prints again at this width, the way a mark reaches the holder cut in two by a read.
	const seq = process.env.KEEP_TEST_CUT_MARK
	if (seq && size().cols === 90) {
		const mark = (part) => `\x1b]7717;namzu-reprint;${part};${seq}\x07`
		process.stdout.write(mark('start').slice(0, 12))
		setTimeout(() => process.stdout.write(`${mark('start').slice(12)}AGAIN${mark('end')}`), 100)
	}
})
process.stdin.setRawMode(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (data) => {
	tell('input', { data })
	if (data === 'q') {
		process.stdout.write('\x1b[?2004l\x1b[<u\x1b[?1000l\x1b[?25hBYE\r\n')
		leave(0)
	} else if (data === 'c') leave(3)
	else if (data === 'p') process.stdout.write('\x1b[6n')
	else process.stdout.write(`GOT ${JSON.stringify(data)}\r\n`)
})
process.stdout.write('\x1b[?2004h\x1b[>1u\x1b[?1000h\x1b[?25lREADY\r\n')
// As the real program does once, at its start.
if (process.env.KEEP_TEST_ASK_KEYBOARD === '1') process.stdout.write('\x1b[?u')
tell('start', size())

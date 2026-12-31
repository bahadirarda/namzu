/** A viewer as a process of its own, for the tests: shows one record and says how it ended. */
import { readKeptRecord } from '../records.js'
import { viewKept } from '../viewer.js'

const [home, id] = process.argv.slice(2) as [string, string]
const record = readKeptRecord(home, id)
if (!record) throw new Error('no record')
const outcome = await viewKept(record, {
	stdin: process.stdin,
	stdout: process.stdout,
	// The screen is drawn a moment before keys are taken: a test that types waits for this.
	onReady: () => process.stdout.write('\x1b]7717;takes-keys\x07'),
})
process.stdout.write(`OUTCOME ${JSON.stringify(outcome)}\r\n`)
process.exit(0)

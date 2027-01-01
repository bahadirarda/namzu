// A stand-in for `namzu schedule __fire`: says which run it is over the test's socket (its port is in
// `<home>/slow-fire.port`), and when told to go on logs every 100 ms for a second, writes its result
// and closes the socket. Its stdout is a file, so its parent dying does not kill it.
// argv: schedule __fire --home H --job J --run R ...
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'

const arg = (name) => process.argv[process.argv.indexOf(`--${name}`) + 1]
const home = arg('home')
const job = arg('job')
const run = arg('run')
const port = Number(readFileSync(join(home, 'slow-fire.port'), 'utf8'))
const test = connect(port, '127.0.0.1', () => test.write(`${run}\n`))
let told = false
// A test that ends without letting it on takes it along.
test.on('close', () => {
	if (!told) process.exit(1)
})
test.once('data', () => {
	told = true
	let n = 0
	const timer = setInterval(() => {
		process.stdout.write(`tick ${n++}\n`)
		if (n === 10) {
			clearInterval(timer)
			const dir = join(home, 'schedule', 'runs', job)
			mkdirSync(dir, { recursive: true })
			writeFileSync(
				join(dir, `${run}.json`),
				JSON.stringify({
					v: 1,
					kind: 'schedule-run-result',
					runId: run,
					jobId: job,
					status: 'completed',
					exitCode: 0,
					startedAt: new Date().toISOString(),
					endedAt: new Date().toISOString(),
				}),
			)
			test.end()
		}
	}, 100)
})

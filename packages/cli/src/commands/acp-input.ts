/**
 * The desktop host's input, one message per turn of the event loop.
 *
 * A pipe hands over several lines at once and the transport reads them all before the answer to the
 * first has been acted on, so a tab's events overtake answers the application sent ahead of them.
 * The browser driver starts listening for a page's contexts only once it has such an answer, and the
 * ones that overtook it are lost: a read of a page that was already open then never returns.
 */

import { PassThrough, type Readable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'

export function oneMessagePerTurn(source: Readable): PassThrough {
	const out = new PassThrough()
	const decoder = new StringDecoder('utf8')
	const waiting: string[] = []
	let partial = ''
	let scheduled = false
	let ended = false
	const next = (): void => {
		scheduled = false
		if (out.writableEnded) return
		const line = waiting.shift()
		if (line !== undefined) out.write(line)
		if (waiting.length > 0) schedule()
		else if (ended) out.end()
	}
	const schedule = (): void => {
		if (scheduled) return
		scheduled = true
		setImmediate(next)
	}
	source.on('data', (chunk: Buffer | string) => {
		const parts = (partial + (typeof chunk === 'string' ? chunk : decoder.write(chunk))).split('\n')
		partial = parts.pop() ?? ''
		for (const line of parts) waiting.push(`${line}\n`)
		if (waiting.length > 0) schedule()
	})
	const finish = (): void => {
		if (ended) return
		ended = true
		schedule()
	}
	source.on('end', finish)
	// A pipe torn down without ending still ends what is read from here.
	source.on('close', finish)
	source.on('error', (error) => out.destroy(error))
	return out
}

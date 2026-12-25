import { afterEach, expect, it, vi } from 'vitest'
import { PictureRecord, ScreenVideoDetail } from './screen-video-detail.js'

const ntp = () => Date.now() + 2_208_988_800_000
function setup(initial = 1, source = 2720) {
	vi.useFakeTimers()
	const track = {
		kind: 'video',
		readyState: 'live',
		muted: false,
		enabled: true,
		getSettings: () => ({ width: source, height: Math.round(source / 3.55) }),
	}
	let scale = initial
	let connected = true
	let id = 0
	const sender = {
		track,
		getStats: vi.fn(),
		getParameters: vi.fn(() => ({
			transactionId: String(++id),
			encodings: [{ active: true, scaleResolutionDownBy: scale, maxBitrate: 530000 }],
			degradationPreference: 'maintain-resolution',
		})),
		setParameters: vi.fn(async (p: RTCRtpSendParameters) => {
			scale = p.encodings[0].scaleResolutionDownBy ?? 1
		}),
	}
	const detail = new ScreenVideoDetail(
		sender as unknown as RTCRtpSender,
		track as unknown as MediaStreamTrack,
		() => connected,
	)
	const prepare = async () => {
		detail.start()
		detail.inspect(null)
		await vi.advanceTimersByTimeAsync(0)
	}
	return {
		detail,
		track,
		sender,
		getScale: () => scale,
		renegotiate: (value: number) => {
			scale = value
		},
		disconnect: () => {
			connected = false
		},
		prepare,
	}
}

afterEach(() => vi.useRealTimers())

it('never changes quality on an unsupported session or an unapproved request', async () => {
	const { detail, sender } = setup()
	detail.start()
	expect(detail.inspect(ntp())).toBeUndefined()
	await vi.advanceTimersByTimeAsync(3000)
	expect(sender.getStats).not.toHaveBeenCalled()
	expect(sender.setParameters).not.toHaveBeenCalled()
})

it('preserves the authorized scale until requested, restores at the original deadline and rejects replays', async () => {
	const { detail, sender, getScale } = setup(2)
	detail.inspect(null)
	expect(sender.getStats).not.toHaveBeenCalled()
	detail.start()
	await vi.advanceTimersByTimeAsync(0)
	expect(getScale()).toBe(2)
	expect(sender.getParameters).not.toHaveBeenCalled()
	const first = ntp()
	expect(detail.inspect(first)).toBeUndefined()
	expect(detail.inspect(first)).toBeUndefined()
	expect(getScale()).toBe(1)
	await vi.advanceTimersByTimeAsync(2500)
	expect(detail.inspect(ntp())).toBe('inspection_pending')
	await vi.advanceTimersByTimeAsync(500)
	expect(getScale()).toBe(2)
	expect(detail.inspect(first)).toBeUndefined()
	expect(detail.inspect(ntp() + 1)).toBeUndefined()
	expect(sender.setParameters).toHaveBeenCalledTimes(2)
	expect(sender.setParameters.mock.calls[0]?.[0]).toMatchObject({
		encodings: [{ maxBitrate: 530000, scaleResolutionDownBy: 1 }],
		degradationPreference: 'maintain-resolution',
	})
	expect(vi.getTimerCount()).toBe(0)
})

it.each([2720, 1024, 5120])(
	'never downscales a full-quality sender (%d source)',
	async (source) => {
		const { detail, sender, prepare } = setup(1, source)
		await prepare()
		expect(sender.getParameters).not.toHaveBeenCalled()
		expect(detail.inspect(ntp())).toBe('no_more_detail')
		expect(detail.inspect(ntp())).toBeUndefined()
		await vi.advanceTimersByTimeAsync(3000)
		expect(sender.getStats).not.toHaveBeenCalled()
		expect(sender.setParameters).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	},
)

it.each([1.5, 2])(
	'reports no further detail at the source ceiling with scale %d',
	async (scale) => {
		const { detail, sender, prepare } = setup(scale, 5440)
		await prepare()
		expect(detail.inspect(ntp())).toBe('no_more_detail')
		expect(sender.setParameters).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	},
)

it('never reports a skip for unavailable or invalid sender parameters', async () => {
	const { detail, sender, prepare, renegotiate } = setup()
	await prepare()
	const missing = sender.getParameters()
	Reflect.deleteProperty(missing.encodings[0], 'scaleResolutionDownBy')
	const inactive = sender.getParameters()
	inactive.encodings[0].active = false
	sender.getParameters
		.mockReturnValueOnce(missing)
		.mockReturnValueOnce(inactive)
		.mockImplementationOnce(() => {
			throw new Error('sender gone')
		})
	for (const scale of [1, 1, 1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
		renegotiate(scale)
		await vi.advanceTimersByTimeAsync(1)
		expect(detail.inspect(ntp())).toBeUndefined()
	}
	expect(sender.setParameters).not.toHaveBeenCalled()
	expect(vi.getTimerCount()).toBe(0)
})

it('requires a fresh authorized request on the original live track before giving a reason', async () => {
	const { detail, track, sender } = setup()
	expect(detail.inspect(null)).toBeUndefined()
	expect(detail.inspect(ntp())).toBeUndefined()
	detail.start()
	track.muted = true
	expect(detail.inspect(ntp())).toBeUndefined()
	track.muted = false
	track.enabled = false
	expect(detail.inspect(ntp())).toBeUndefined()
	track.enabled = true
	sender.track = { ...track }
	expect(detail.inspect(ntp())).toBeUndefined()
	sender.track = track
	detail.close()
	expect(detail.inspect(ntp())).toBeUndefined()
	expect(sender.getParameters).not.toHaveBeenCalled()
})

it('respects the input and requested detail ceilings even with an existing downscale', async () => {
	const { detail, getScale, prepare } = setup(2, 4000)
	await prepare()
	expect(getScale()).toBe(2)
	detail.inspect(ntp())
	expect(getScale()).toBeCloseTo(4000 / 2720)
	await vi.advanceTimersByTimeAsync(3000)
	expect(getScale()).toBe(2)
})

it('uses the scale at request time and does not undo a later negotiation', async () => {
	const { detail, sender, getScale, prepare, renegotiate } = setup()
	await prepare()
	renegotiate(2)
	detail.inspect(ntp())
	expect(getScale()).toBe(1)
	renegotiate(1.5)
	await vi.advanceTimersByTimeAsync(3000)
	expect(getScale()).toBe(1.5)
	expect(sender.setParameters).toHaveBeenCalledOnce()
})

it('re-reads the current RTP transaction after a rejected request and restores after a mute', async () => {
	const { detail, sender, getScale, prepare, track } = setup(2)
	await prepare()
	sender.setParameters.mockRejectedValueOnce(new Error('expired'))
	detail.inspect(ntp())
	await vi.advanceTimersByTimeAsync(1)
	expect(getScale()).toBe(1)
	expect(sender.setParameters.mock.calls[0]?.[0].transactionId).not.toBe(
		sender.setParameters.mock.calls[1]?.[0].transactionId,
	)
	track.muted = true
	detail.interrupt()
	await vi.advanceTimersByTimeAsync(1)
	expect(getScale()).toBe(2)
	detail.inspect(ntp())
	expect(getScale()).toBe(2)
	expect(vi.getTimerCount()).toBe(0)
})

it('rolls back a delayed detail transaction that settles after its deadline', async () => {
	const { detail, sender, getScale, prepare } = setup(2)
	await prepare()
	let finish!: () => void
	const set = sender.setParameters.getMockImplementation()
	sender.setParameters.mockImplementationOnce(async (p) => {
		await new Promise<void>((done) => {
			finish = done
		})
		await set?.(p)
	})
	detail.inspect(ntp())
	await vi.advanceTimersByTimeAsync(3100)
	expect(sender.setParameters).toHaveBeenCalledOnce()
	finish()
	await vi.advanceTimersByTimeAsync(0)
	expect(sender.setParameters).toHaveBeenCalledTimes(2)
	expect(getScale()).toBe(2)
})

it('never restores a delayed inspection or reuses a frame on a replacement source', async () => {
	const { detail, sender, track, prepare } = setup(2)
	await prepare()
	let finish!: () => void
	sender.setParameters.mockImplementationOnce(
		() =>
			new Promise<void>((done) => {
				finish = done
			}),
	)
	const old = ntp()
	detail.inspect(old)
	expect(sender.setParameters).toHaveBeenCalledOnce()
	await vi.advanceTimersByTimeAsync(40)
	detail.interrupt()
	sender.track = { ...track }
	finish()
	await vi.advanceTimersByTimeAsync(3100)
	expect(detail.inspect(ntp())).toBeUndefined()
	expect(sender.setParameters).toHaveBeenCalledOnce()
	sender.track = track
	expect(detail.inspect(old)).toBeUndefined()
	expect(sender.setParameters).toHaveBeenCalledOnce()
	detail.inspect(ntp())
	expect(sender.setParameters).toHaveBeenCalledTimes(2)
	detail.close()
})

it('does not report a pending boost after both parameter updates failed', async () => {
	const { detail, sender, prepare } = setup(2)
	await prepare()
	sender.setParameters.mockRejectedValue(new Error('unsupported'))
	expect(detail.inspect(ntp())).toBeUndefined()
	await vi.advanceTimersByTimeAsync(1)
	expect(sender.setParameters).toHaveBeenCalledTimes(2)
	expect(vi.getTimerCount()).toBe(0)
	expect(detail.inspect(ntp())).toBeUndefined()
	await vi.advanceTimersByTimeAsync(1)
	expect(sender.setParameters).toHaveBeenCalledTimes(4)
})

it('takes a picture however long ago it was seen, while nothing has retired it', async () => {
	const { detail, getScale, prepare } = setup(2)
	await prepare()
	const seen = ntp() + 1
	await vi.advanceTimersByTimeAsync(6000)
	detail.inspect(seen)
	expect(getScale()).toBe(1)
	detail.close()
})

it('rejects pictures from before an interruption, requests during an outage and late updates after close', async () => {
	const { detail, sender, prepare, disconnect } = setup(2)
	await prepare()
	const old = ntp() + 1
	await vi.advanceTimersByTimeAsync(6000)
	detail.interrupt()
	const done = vi.fn()
	detail.inspect(old, done)
	detail.inspect(Number.NaN, done)
	expect(done.mock.calls).toEqual([['stale'], ['stale']])
	// A picture taken after the interruption, so that only the lost connection refuses it.
	await vi.advanceTimersByTimeAsync(1)
	disconnect()
	detail.inspect(ntp(), done)
	expect(done).toHaveBeenLastCalledWith('unavailable')
	await vi.advanceTimersByTimeAsync(100)
	expect(sender.setParameters).not.toHaveBeenCalled()
	expect(vi.getTimerCount()).toBe(0)
})

it('takes no request after it was closed, though the connection stands', async () => {
	const { detail, sender, prepare } = setup(2)
	await prepare()
	detail.close()
	await vi.advanceTimersByTimeAsync(1)
	expect(detail.inspect(ntp())).toBeUndefined()
	await vi.advanceTimersByTimeAsync(100)
	expect(sender.setParameters).not.toHaveBeenCalled()
	expect(vi.getTimerCount()).toBe(0)
})

it.each([
	['an interruption', 'stale'],
	['its time running out', 'timeout'],
] as const)('answers a request still waiting at %s as %s', async (end, outcome) => {
	const { detail, sender, prepare } = setup(2)
	await prepare()
	sender.getStats.mockResolvedValue(new Map())
	const done = vi.fn()
	detail.inspect(ntp(), done)
	await vi.advanceTimersByTimeAsync(1)
	if (end === 'an interruption') detail.interrupt()
	else await vi.advanceTimersByTimeAsync(3000)
	expect(done.mock.calls).toEqual([[outcome]])
	detail.close()
})

it('ignores requests when the existing source size is unavailable', async () => {
	const { detail, sender, prepare } = setup(2, 0)
	await prepare()
	expect(detail.inspect(ntp())).toBeUndefined()
	await vi.advanceTimersByTimeAsync(3000)
	expect(sender.setParameters).not.toHaveBeenCalled()
	expect(vi.getTimerCount()).toBe(0)
})

it('gives each picture time the size that was being sent then, and none while the size is changing', () => {
	const record = new PictureRecord(1000)
	record.note(2000, 1024, 287, 10)
	record.note(3000, 1024, 287, 20)
	record.changing(4000, { width: 2720, height: 766 })
	expect(record.settled).toBe(false)
	// Too close to the change to say which of the two sizes it had.
	expect(record.sizeOf(3950)).toBeUndefined()
	// A report that still shows the old size proves nothing.
	record.note(4500, 1024, 287, 25)
	expect(record.sizeOf(4500)).toBeUndefined()
	record.note(5000, 2720, 766, 30)
	expect(record.settled).toBe(true)
	expect(record.sizeOf(2500)).toEqual({ width: 1024, height: 287 })
	expect(record.sizeOf(6000)).toEqual({ width: 2720, height: 766 })
	// Between the change and the report that showed it, and before anything was sent.
	expect(record.sizeOf(4500)).toBeUndefined()
	expect(record.sizeOf(500)).toBeUndefined()
})

it('keeps the size it knew where the sender refused a change, and forgets pictures past its record', () => {
	const record = new PictureRecord(1000)
	record.note(2000, 1024, 287, 10)
	record.changing(3000, { width: 2720, height: 766 })
	record.refused(3100)
	expect(record.sizeOf(5000)).toEqual({ width: 1024, height: 287 })
	record.note(6000, 1024, 287, 2000)
	record.note(7000, 1024, 287, 4000)
	expect(record.sizeOf(2000)).toBeUndefined()
	expect(record.sizeOf(7000)).toEqual({ width: 1024, height: 287 })
})

import { describe, expect, it } from 'vitest'
import {
	SHRINK_STEPS,
	type ShrinkStep,
	chooseShrink,
	isAnimatedPicture,
	needsShrink,
	shrinkTarget,
	shrinkTargetBytes,
} from './shrink-image.js'

const bytes = (n: number) => new Uint8Array(n)

describe('when a picture is worth re-encoding', () => {
	it('is over 2000 px on a side or over 512,000 bytes, and not otherwise', () => {
		expect(needsShrink(2000, 1500, 512_000)).toBe(false)
		expect(needsShrink(2001, 10, 100)).toBe(true)
		expect(needsShrink(10, 2001, 100)).toBe(true)
		expect(needsShrink(800, 600, 512_001)).toBe(true)
	})
})

describe('the steps', () => {
	it('run 2000, 1500, 1125, 843 and 632 at 0.9, 0.8, 0.7, then 500 at 0.7', () => {
		expect(SHRINK_STEPS).toHaveLength(16)
		expect(SHRINK_STEPS.slice(0, 4)).toEqual([
			{ side: 2000, quality: 0.9 },
			{ side: 2000, quality: 0.8 },
			{ side: 2000, quality: 0.7 },
			{ side: 1500, quality: 0.9 },
		])
		expect(SHRINK_STEPS.at(-2)).toEqual({ side: 632, quality: 0.7 })
		expect(SHRINK_STEPS.at(-1)).toEqual({ side: 500, quality: 0.7 })
	})

	it('aim for 512,000 bytes, or the file itself when it is smaller', () => {
		expect(shrinkTargetBytes(4_000_000)).toBe(512_000)
		expect(shrinkTargetBytes(300_000)).toBe(300_000)
	})
})

describe('the target type', () => {
	it('is WebP for PNG, GIF and WebP when the encoder is there, JPEG otherwise', () => {
		expect(shrinkTarget('image/png', true)).toBe('image/webp')
		expect(shrinkTarget('image/gif', true)).toBe('image/webp')
		expect(shrinkTarget('image/webp', true)).toBe('image/webp')
		expect(shrinkTarget('image/png', false)).toBe('image/jpeg')
		expect(shrinkTarget('image/jpeg', true)).toBe('image/jpeg')
	})
})

describe('choosing a result', () => {
	const run = (input: { width: number; height: number; size: number }, sizes: number[]) => {
		const tried: ShrinkStep[] = []
		return chooseShrink({
			...input,
			encode: async (step) => {
				tried.push(step)
				const n = sizes[tried.length - 1] ?? sizes.at(-1) ?? 1
				return { bytes: bytes(n), width: step.side, height: step.side }
			},
		}).then((result) => ({ result, tried }))
	}

	it('leaves a small picture alone and tries nothing', async () => {
		const { result, tried } = await run({ width: 800, height: 600, size: 100_000 }, [1])
		expect(result).toBeUndefined()
		expect(tried).toHaveLength(0)
	})

	it('stops at the first step that reaches the target', async () => {
		const { result, tried } = await run(
			{ width: 4000, height: 3000, size: 6_000_000 },
			[900_000, 700_000, 480_000],
		)
		expect(tried).toHaveLength(3)
		expect(result?.bytes.byteLength).toBe(480_000)
	})

	it('uses the smallest result when none reaches the target', async () => {
		const { result, tried } = await run(
			{ width: 4000, height: 3000, size: 6_000_000 },
			[
				900_000, 800_000, 700_000, 650_000, 600_000, 550_000, 520_000, 530_000, 540_000, 560_000,
				570_000, 580_000, 590_000, 595_000, 596_000, 597_000,
			],
		)
		expect(tried).toHaveLength(SHRINK_STEPS.length)
		expect(result?.bytes.byteLength).toBe(520_000)
	})

	it('keeps the original when the result is no smaller and the picture is not over 3000 px', async () => {
		const { result } = await run({ width: 2400, height: 1800, size: 600_000 }, [700_000])
		expect(result).toBeUndefined()
	})

	it('does not keep an original over 3000 px that no request of many pictures takes', async () => {
		const { result } = await run({ width: 4000, height: 3000, size: 5_000 }, [6_000])
		expect(result).toBeDefined()
	})
})

describe('animated pictures', () => {
	const gif = (frames: number) =>
		new Uint8Array([
			...[71, 73, 70, 56, 57, 97],
			...Array.from({ length: frames }, () => [0x21, 0xf9, 0x04, 0, 0, 0, 0, 0]).flat(),
		])
	it('a GIF with more than one frame is animated, one frame is not', () => {
		expect(isAnimatedPicture(gif(3), 'image/gif')).toBe(true)
		expect(isAnimatedPicture(gif(1), 'image/gif')).toBe(false)
	})
	it('a PNG with an animation control chunk before its data is animated', () => {
		const sig = [137, 80, 78, 71, 13, 10, 26, 10]
		const chunk = (name: string, length: number) => [
			0,
			0,
			0,
			length,
			...[...name].map((c) => c.charCodeAt(0)),
			...new Array(length + 4).fill(0),
		]
		expect(
			isAnimatedPicture(
				new Uint8Array([...sig, ...chunk('IHDR', 13), ...chunk('acTL', 8)]),
				'image/png',
			),
		).toBe(true)
		expect(
			isAnimatedPicture(
				new Uint8Array([...sig, ...chunk('IHDR', 13), ...chunk('IDAT', 4)]),
				'image/png',
			),
		).toBe(false)
	})
	it('a WebP with the animation flag is animated', () => {
		const webp = new Uint8Array(30)
		webp.set(
			[...'RIFF'].map((c) => c.charCodeAt(0)),
			0,
		)
		webp.set(
			[...'WEBPVP8X'].map((c) => c.charCodeAt(0)),
			8,
		)
		webp[20] = 0x02
		expect(isAnimatedPicture(webp, 'image/webp')).toBe(true)
		webp[20] = 0
		expect(isAnimatedPicture(webp, 'image/webp')).toBe(false)
	})
})

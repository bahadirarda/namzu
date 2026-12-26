import { useEffect, useState } from 'react'

/** The outputs by name, without the system's own stand-ins for whichever one it uses. */
function outputsOfTheirOwn(devices: readonly MediaDeviceInfo[]): MediaDeviceInfo[] {
	return devices.filter(
		(device) =>
			device.kind === 'audiooutput' &&
			!!device.label &&
			!!device.deviceId &&
			device.deviceId !== 'default' &&
			device.deviceId !== 'communications',
	)
}

/** The id an audio context takes for the speaker of this name; undefined for the system's own. */
export async function speakerIdNamed(name: string): Promise<string | undefined> {
	try {
		const devices = await navigator.mediaDevices.enumerateDevices()
		return outputsOfTheirOwn(devices).find((device) => device.label === name)?.deviceId
	} catch {
		return undefined
	}
}

/** The speakers by name, kept up to date; empty while unknown or where the system names none. */
export function useSpeakerNames(): string[] {
	const [names, setNames] = useState<string[]>([])
	useEffect(() => {
		const media = globalThis.navigator?.mediaDevices
		if (!media?.enumerateDevices) return
		let live = true
		const read = () =>
			void media
				.enumerateDevices()
				.then((devices) => {
					if (live) setNames([...new Set(outputsOfTheirOwn(devices).map((device) => device.label))])
				})
				.catch(() => undefined)
		read()
		media.addEventListener?.('devicechange', read)
		return () => {
			live = false
			media.removeEventListener?.('devicechange', read)
		}
	}, [])
	return names
}

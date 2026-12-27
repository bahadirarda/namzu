/** The pictures of one part of the screen, deleted from the terminal when that part goes. */

import { useEffect, useState } from 'react'
import { PictureStore } from './store.js'

/** The store for a part of the screen drawn to `stdout`, or null where no picture is drawn. */
export function usePictures(
	supported: boolean,
	stdout: Pick<NodeJS.WriteStream, 'write'>,
): PictureStore | null {
	const [store] = useState(() =>
		supported ? new PictureStore((sequence) => void stdout.write(sequence)) : null,
	)
	useEffect(() => () => store?.release(), [store])
	return store
}

import { useState } from 'react'
import type { PictureDiffView } from '../../shared/picture.js'
import { filePathParts } from './file-path-parts.js'

/** One side of a changed picture; "No image" where there is none to draw. */
function Side({ src, alt }: { src: string | null; alt: string }) {
	// The source that would not draw, so a new one is tried again.
	const [broken, setBroken] = useState<string>()
	return (
		<div className="changes-picture-side">
			{src && broken !== src ? (
				<img src={src} alt={alt} onError={() => setBroken(src)} />
			) : (
				<p>No image</p>
			)}
		</div>
	)
}

/** A changed picture, before and after. A new picture has no before side at all. */
export function PictureSides({ path, picture }: { path: string; picture: PictureDiffView }) {
	const { name } = filePathParts(path)
	return (
		<div className="changes-picture-sides" data-new={picture.before === null || undefined}>
			{picture.before !== null && <Side src={picture.before.src} alt={`${name}, before`} />}
			<Side src={picture.after?.src ?? null} alt={`${name}, after`} />
		</div>
	)
}

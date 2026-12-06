/**
 * The same folder can be named three ways on Windows with the engine in WSL: `C:\work\app`,
 * `/mnt/c/work/app` and `\\wsl.localhost\Ubuntu\home\me\app` (also `\\wsl$\...`). A path an
 * output names may use another spelling than the project's own, so both are brought to one
 * form before they are compared.
 */
function canonical(path: string): string {
	let value = path.replace(/\\/g, '/')
	const unc = /^\/\/(?:wsl\.localhost|wsl\$)\/[^/]+(\/.*)?$/i.exec(value)
	if (unc) value = unc[1] ?? '/'
	const mounted = /^\/mnt\/([a-z])(\/.*)?$/i.exec(value)
	if (mounted) value = `${mounted[1]?.toUpperCase()}:${mounted[2] ?? '/'}`
	return value.replace(/\/+$/, '')
}

/** The project-relative path of `path` when it lies inside `root`, otherwise `path` as given. */
export function projectRelativePath(root: string | undefined, path: string): string {
	if (!root) return path
	const base = canonical(root)
	const target = canonical(path)
	const windowsLike = /^[A-Za-z]:/.test(base)
	const a = windowsLike ? base.toLowerCase() : base
	const b = windowsLike ? target.toLowerCase() : target
	return base && b.startsWith(`${a}/`) ? target.slice(base.length + 1) : path
}

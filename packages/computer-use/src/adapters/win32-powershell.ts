import type {
	ComputerUseAction,
	ComputerUseCapabilities,
	ComputerUseResult,
	DisplayGeometry,
	DisplayInfo,
	MouseButton,
	Point,
	ScreenArea,
	ScrollDirection,
	WindowInfo,
} from '@namzu/sdk'
import { screenAreasOf } from '../a11y/interface.js'
import { hasExecutable, runCommandOrThrow } from '../util/spawn.js'
import { type Adapter, AdapterUnavailableError } from './types.js'
import { type WslProbes, isWsl, realWslProbes, wslChildEnv, wslPowerShellPath } from './wsl.js'

/**
 * The Windows fallback: one `powershell.exe` per action, as this package has
 * always done. It is used when cua-driver cannot be (see `./win32.ts`), so it
 * keeps the host contract — physical pixels, the captured display described
 * — and nothing more: windows are listed but not acted on, and a new process
 * (about 0.3–0.8 s) starts for every action.
 */

// ---------------------------------------------------------------------------
// Key translation: our input ("ctrl+c") → PowerShell SendKeys format ("^c").
// ---------------------------------------------------------------------------

const SENDKEYS_MODIFIER: Readonly<Record<string, string>> = {
	cmd: '^',
	command: '^',
	ctrl: '^',
	control: '^',
	meta: '^',
	super: '^',
	win: '^',
	alt: '%',
	option: '%',
	opt: '%',
	shift: '+',
}

const SENDKEYS_SPECIAL: Readonly<Record<string, string>> = {
	enter: '{ENTER}',
	return: '{ENTER}',
	escape: '{ESC}',
	esc: '{ESC}',
	tab: '{TAB}',
	backspace: '{BACKSPACE}',
	delete: '{DELETE}',
	forward_delete: '{DELETE}',
	space: ' ',
	up: '{UP}',
	down: '{DOWN}',
	left: '{LEFT}',
	right: '{RIGHT}',
	home: '{HOME}',
	end: '{END}',
	page_up: '{PGUP}',
	page_down: '{PGDN}',
	f1: '{F1}',
	f2: '{F2}',
	f3: '{F3}',
	f4: '{F4}',
	f5: '{F5}',
	f6: '{F6}',
	f7: '{F7}',
	f8: '{F8}',
	f9: '{F9}',
	f10: '{F10}',
	f11: '{F11}',
	f12: '{F12}',
}

export function translateKeyToSendKeys(combo: string): string {
	const parts = combo
		.split('+')
		.map((p) => p.trim())
		.filter((p) => p.length > 0)
	if (parts.length === 0) throw new Error('translateKeyToSendKeys: empty key combo')
	const main = parts[parts.length - 1] ?? ''
	const mods = parts.slice(0, -1)
	const modifierPrefix = mods
		.map((m) => {
			const prefix = SENDKEYS_MODIFIER[m.toLowerCase()]
			if (!prefix) throw new Error(`translateKeyToSendKeys: unknown modifier "${m}"`)
			return prefix
		})
		.join('')
	const special = SENDKEYS_SPECIAL[main.toLowerCase()]
	if (special) return modifierPrefix + special
	// Single printable chars pass through as-is; longer names stay literal and
	// SendKeys will fall back to per-character typing.
	return modifierPrefix + main
}

// ---------------------------------------------------------------------------
// One PowerShell invocation per action. The script travels as
// `-EncodedCommand` (UTF-16LE base64), so no character of it — and none of
// the text being typed — reaches a command-line parser.
// ---------------------------------------------------------------------------

/** PowerShell's `-EncodedCommand` form: the script as UTF-16LE, base64. */
export function encodePowerShellCommand(script: string): string {
	return Buffer.from(script, 'utf16le').toString('base64')
}

export function powerShellArguments(script: string): string[] {
	return [
		'-NoLogo',
		'-NoProfile',
		'-NonInteractive',
		'-ExecutionPolicy',
		'Bypass',
		'-EncodedCommand',
		encodePowerShellCommand(`$ProgressPreference = 'SilentlyContinue'\n${script}`),
	]
}

/**
 * Compiled into every invocation, and the first thing each one runs: the
 * process becomes per-monitor DPI aware (V2, then the Windows 8.1 API, then
 * the Vista one) before it reads a bound, captures or moves anything, so
 * all of those are physical pixels. Without it a display at 150 % reported
 * two thirds of its size and the capture showed only its top-left part.
 */
const DESKTOP_TYPE = `
if (-not ([System.Management.Automation.PSTypeName]'Namzu.Desktop').Type) {
	Add-Type -TypeDefinition @"
	using System;
	using System.Runtime.InteropServices;
	namespace Namzu {
		public static class Desktop {
			[DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
			[DllImport("shcore.dll")] static extern int SetProcessDpiAwareness(int value);
			[DllImport("user32.dll")] static extern bool SetProcessDPIAware();
			[DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
			[DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
			[StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
			[StructLayout(LayoutKind.Sequential)]
			public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
			[StructLayout(LayoutKind.Sequential)]
			public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
			[StructLayout(LayoutKind.Explicit)]
			public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
			[StructLayout(LayoutKind.Sequential)]
			public struct INPUT { public uint type; public INPUTUNION u; }
			[DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
			[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
			public static void MakeDpiAware() {
				try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (Exception) {}
				try { if (SetProcessDpiAwareness(2) == 0) return; } catch (Exception) {}
				try { SetProcessDPIAware(); } catch (Exception) {}
			}
			public static double PrimaryScale() { return ScaleAt(0, 0); }
			public static double ScaleAt(int px, int py) {
				try {
					uint x, y;
					POINT at = new POINT(); at.X = px; at.Y = py;
					IntPtr monitor = MonitorFromPoint(at, 1);
					if (GetDpiForMonitor(monitor, 0, out x, out y) == 0 && x > 0) return x / 96.0;
				} catch (Exception) {}
				return 1.0;
			}
			static INPUT Mouse(uint flags, uint data) {
				INPUT input = new INPUT(); input.type = 0; input.u.mi.dwFlags = flags; input.u.mi.mouseData = data; return input;
			}
			static INPUT Key(ushort vk, ushort scan, uint flags) {
				INPUT input = new INPUT(); input.type = 1; input.u.ki.wVk = vk; input.u.ki.wScan = scan; input.u.ki.dwFlags = flags; return input;
			}
			static void Send(params INPUT[] inputs) {
				SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
			}
			public static void MouseEvent(uint flags, uint data) { Send(Mouse(flags, data)); }
			public static void Click(uint down, uint up) { Send(Mouse(down, 0), Mouse(up, 0)); }
			public static void TypeText(string text) {
				for (int i = 0; i < text.Length; i++) {
					char c = text[i];
					if (c == '\\r' && i + 1 < text.Length && text[i + 1] == '\\n') continue;
					if (c == '\\r' || c == '\\n') { Send(Key(0x0D, 0, 0), Key(0x0D, 0, 2)); continue; }
					if (c == '\\t') { Send(Key(0x09, 0, 0), Key(0x09, 0, 2)); continue; }
					// KEYEVENTF_UNICODE: the character itself, whatever the keyboard layout.
					Send(Key(0, c, 4), Key(0, c, 4 | 2));
				}
			}
		}
	}
"@
}
[Namzu.Desktop]::MakeDpiAware()
`.trim()

const MOUSEEVENTF = {
	leftDown: 0x0002,
	leftUp: 0x0004,
	rightDown: 0x0008,
	rightUp: 0x0010,
	middleDown: 0x0020,
	middleUp: 0x0040,
	wheel: 0x0800,
	hwheel: 0x01000,
} as const

const MOUSE_DOWN_UP: Readonly<Record<MouseButton, readonly [number, number]>> = {
	left: [MOUSEEVENTF.leftDown, MOUSEEVENTF.leftUp],
	right: [MOUSEEVENTF.rightDown, MOUSEEVENTF.rightUp],
	middle: [MOUSEEVENTF.middleDown, MOUSEEVENTF.middleUp],
}

/**
 * Every window on screen, front to back. With `surfaces` the floating tool windows too: those are
 * in a picture of the screen although nobody works in them.
 */
function windowsScript(surfaces: boolean): string {
	return `
${DESKTOP_TYPE}
if (-not ([System.Management.Automation.PSTypeName]'Namzu.Windows').Type) {
	Add-Type -TypeDefinition @"
	using System;
	using System.Collections.Generic;
	using System.Runtime.InteropServices;
	using System.Text;
	namespace Namzu {
		public class Window {
			public string Id; public uint ProcessId; public string Title;
			public int X; public int Y; public int Width; public int Height; public bool Minimized; public bool Focused;
		}
		public static class Windows {
			[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
			public delegate bool Each(IntPtr h, IntPtr l);
			[DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr l);
			[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
			[DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
			[DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
			[DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
			[DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
			[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
			[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
			[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder text, int max);
			[DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmValue(IntPtr h, int attribute, out int value, int size);
			[DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmRect(IntPtr h, int attribute, out RECT value, int size);
			public static Window[] List(bool surfaces) {
				List<Window> found = new List<Window>();
				IntPtr front = GetForegroundWindow();
				if (front != IntPtr.Zero) front = GetAncestor(front, 2);
				EnumWindows(delegate(IntPtr h, IntPtr l) {
					int cloaked;
					if (!IsWindowVisible(h) || (DwmValue(h, 14, out cloaked, 4) == 0 && cloaked != 0)) return true;
					int style = GetWindowLong(h, -20);
					if (!surfaces && (style & 0x80) != 0 && (style & 0x40000) == 0) return true;
					Window window = new Window();
					window.Id = "0x" + h.ToInt64().ToString("x");
					window.Focused = h == front;
					window.Minimized = IsIconic(h);
					RECT r;
					if (DwmRect(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);
					window.X = r.Left; window.Y = r.Top; window.Width = r.Right - r.Left; window.Height = r.Bottom - r.Top;
					uint pid; GetWindowThreadProcessId(h, out pid); window.ProcessId = pid;
					StringBuilder title = new StringBuilder(512);
					GetWindowText(h, title, title.Capacity);
					window.Title = title.ToString();
					found.Add(window);
					return true;
				}, IntPtr.Zero);
				return found.ToArray();
			}
		}
	}
"@
}
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$names = @{}
$rows = @([Namzu.Windows]::List($${surfaces}) | ForEach-Object {
	if (-not $names.ContainsKey($_.ProcessId)) { $names[$_.ProcessId] = [string](Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).ProcessName }
	@{ id = $_.Id; pid = $_.ProcessId; app = $names[$_.ProcessId]; title = $_.Title; x = $_.X; y = $_.Y; width = $_.Width; height = $_.Height; minimized = $_.Minimized; focused = $_.Focused }
})
[Console]::Out.Write((@{ windows = $rows } | ConvertTo-Json -Compress -Depth 4))
`.trim()
}

/** The id of the primary display, whose origin is (0, 0) by definition. */
const PRIMARY = 'primary'

/** Every display, physical, as `$screens`. */
const SCREENS_JSON = `
Add-Type -AssemblyName System.Windows.Forms
$screens = @([System.Windows.Forms.Screen]::AllScreens | ForEach-Object {
	$r = $_.Bounds
	@{ id = $(if ($_.Primary) { '${PRIMARY}' } else { $_.DeviceName }); x = $r.X; y = $r.Y; width = $r.Width; height = $r.Height; scaleFactor = [Namzu.Desktop]::ScaleAt($r.X + 1, $r.Y + 1); primary = $_.Primary }
})
`.trim()

/** The primary display, physical. */
const DISPLAY_JSON = `
Add-Type -AssemblyName System.Windows.Forms
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$display = @{ x = $b.X; y = $b.Y; width = $b.Width; height = $b.Height; scaleFactor = [Namzu.Desktop]::PrimaryScale() }
`.trim()

const GEOMETRY_SCRIPT = `
${DESKTOP_TYPE}
${DISPLAY_JSON}
$display.version = $PSVersionTable.PSVersion.ToString()
[Console]::Out.Write(($display | ConvertTo-Json -Compress))
`.trim()

const LIST_SCRIPT = `
${DESKTOP_TYPE}
${SCREENS_JSON}
[Console]::Out.Write((@{ screens = $screens } | ConvertTo-Json -Compress -Depth 4))
`.trim()

/** A picture of the primary display, or of the one named. */
function screenshotScript(id?: string): string {
	const chosen =
		id === undefined || id === PRIMARY
			? DISPLAY_JSON
			: `
Add-Type -AssemblyName System.Windows.Forms
$screen = [System.Windows.Forms.Screen]::AllScreens | Where-Object { $_.DeviceName -eq '${id.replace(/'/g, "''")}' }
if (-not $screen) { throw 'That display is not connected any more.' }
$b = $screen.Bounds
$display = @{ x = $b.X; y = $b.Y; width = $b.Width; height = $b.Height; scaleFactor = [Namzu.Desktop]::ScaleAt($b.X + 1, $b.Y + 1) }
`.trim()
	return `
${DESKTOP_TYPE}
${chosen}
${SCREENS_JSON}
$display.screens = $screens
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
$display.png = [Convert]::ToBase64String($ms.ToArray())
[Console]::Out.Write(($display | ConvertTo-Json -Compress -Depth 4))
`.trim()
}

const CURSOR_POSITION_SCRIPT = `
${DESKTOP_TYPE}
Add-Type -AssemblyName System.Windows.Forms
$p = [System.Windows.Forms.Cursor]::Position
[Console]::Out.Write((@{ x = $p.X; y = $p.Y } | ConvertTo-Json -Compress))
`.trim()

/** All clicks of one action go in one run, so that they are near enough to count as one gesture. */
function mouseClickScript(at: Point, button: MouseButton, count = 1): string {
	const [down, up] = MOUSE_DOWN_UP[button]
	const click = `[Namzu.Desktop]::Click(${down}, ${up})`
	return `
${DESKTOP_TYPE}
[Namzu.Desktop]::SetCursorPos(${at.x}, ${at.y}) | Out-Null
${Array<string>(count).fill(click).join('\n')}
`.trim()
}

function mouseMoveScript(to: Point): string {
	return `
${DESKTOP_TYPE}
[Namzu.Desktop]::SetCursorPos(${to.x}, ${to.y}) | Out-Null
`.trim()
}

/** Press, move through intermediate points, release: many targets ignore a drag that teleports. */
export function dragPath(from: Point, to: Point, steps = 12): Point[] {
	const path: Point[] = []
	for (let i = 1; i <= steps; i++) {
		path.push({
			x: Math.round(from.x + ((to.x - from.x) * i) / steps),
			y: Math.round(from.y + ((to.y - from.y) * i) / steps),
		})
	}
	return path
}

function mouseDragScript(from: Point, to: Point, button: MouseButton): string {
	const [down, up] = MOUSE_DOWN_UP[button]
	const moves = dragPath(from, to)
		.map(
			(p) =>
				`[Namzu.Desktop]::SetCursorPos(${p.x}, ${p.y}) | Out-Null; Start-Sleep -Milliseconds 15`,
		)
		.join('\n')
	return `
${DESKTOP_TYPE}
[Namzu.Desktop]::SetCursorPos(${from.x}, ${from.y}) | Out-Null
[Namzu.Desktop]::MouseEvent(${down}, 0)
${moves}
[Namzu.Desktop]::MouseEvent(${up}, 0)
`.trim()
}

function scrollScript(at: Point, direction: ScrollDirection, amount: number): string {
	const flag = direction === 'up' || direction === 'down' ? MOUSEEVENTF.wheel : MOUSEEVENTF.hwheel
	const sign = direction === 'up' || direction === 'right' ? 1 : -1
	const mouseData = (sign * 120 * amount) >>> 0 // WHEEL_DELTA * amount, as a DWORD
	return `
${DESKTOP_TYPE}
[Namzu.Desktop]::SetCursorPos(${at.x}, ${at.y}) | Out-Null
[Namzu.Desktop]::MouseEvent(${flag}, ${mouseData})
`.trim()
}

/** The text crosses as base64 UTF-8 and is typed as Unicode key events, so layout and quoting cannot change it. */
function typeTextScript(text: string): string {
	const encoded = Buffer.from(text, 'utf8').toString('base64')
	return `
${DESKTOP_TYPE}
[Namzu.Desktop]::TypeText([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')))
`.trim()
}

function pressKeyScript(combo: string): string {
	const sendKeys = translateKeyToSendKeys(combo)
	return `
${DESKTOP_TYPE}
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('${sendKeys.replace(/'/g, "''")}')
`.trim()
}

// ---------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------

const POWERSHELL_CANDIDATES = ['pwsh', 'powershell', 'pwsh.exe', 'powershell.exe'] as const

export interface Win32PowerShellAdapterOptions {
	readonly env?: NodeJS.ProcessEnv
	readonly platform?: NodeJS.Platform
	/** Why cua-driver is not being used, when this adapter stands in for it. */
	readonly fallbackReason?: string
	/** For tests. */
	readonly wslProbes?: WslProbes
}

async function findPowerShell(
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
	probes: WslProbes,
): Promise<string | null> {
	// Under WSL the Windows side's absolute path: PATH may not carry the
	// Windows directories (appendWindowsPath=false, a systemd service).
	if (isWsl(env, platform, probes)) {
		const absolute = wslPowerShellPath(probes)
		if (absolute) return absolute
	}
	const present = await Promise.all(POWERSHELL_CANDIDATES.map((name) => hasExecutable(name)))
	return POWERSHELL_CANDIDATES.find((_name, index) => present[index]) ?? null
}

/** One row of {@link windowsScript}. */
interface ListedWindow {
	readonly id: string
	readonly pid: number
	readonly app: string
	readonly title: string
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
	readonly minimized: boolean
	readonly focused: boolean
}

/** What the PowerShell path offers. */
export function powerShellCapabilities(): ComputerUseCapabilities {
	return Object.freeze({
		displayServer: 'win32',
		screenshot: true,
		mouse: true,
		keyboard: true,
		cursorPosition: true,
		clipboard: true,
		displays: true,
		// The windows are listed and the one in front is named; none can be switched to.
		frontWindow: true,
		supportedActions: Object.freeze([
			'screenshot' as const,
			'cursor_position' as const,
			'mouse_move' as const,
			'mouse_click' as const,
			'mouse_drag' as const,
			'scroll' as const,
			'type_text' as const,
			'key' as const,
		]),
	})
}

export class Win32PowerShellAdapter implements Adapter {
	readonly capabilities: ComputerUseCapabilities
	private version: string | undefined
	/** The displays as the last script saw them: asking again costs a PowerShell start. */
	private screens: readonly DisplayInfo[] | undefined

	get backend(): string {
		return this.version ? `powershell ${this.version}` : 'powershell'
	}

	private constructor(
		private readonly powershell: string,
		private readonly env: NodeJS.ProcessEnv | undefined,
		readonly fallbackReason: string | undefined,
	) {
		this.capabilities = powerShellCapabilities()
	}

	static async create(
		options: Win32PowerShellAdapterOptions = {},
	): Promise<Win32PowerShellAdapter> {
		const env = options.env ?? process.env
		const platform = options.platform ?? process.platform
		const probes = options.wslProbes ?? realWslProbes
		const powershell = await findPowerShell(env, platform, probes)
		if (!powershell) {
			throw new AdapterUnavailableError(
				`Win32Adapter: neither PowerShell Core nor Windows PowerShell is available on PATH${options.fallbackReason ? `, and cua-driver was not usable: ${options.fallbackReason}` : ''}`,
				[...POWERSHELL_CANDIDATES],
			)
		}
		// Under WSL a systemd service has no working WSL_INTEROP; give it one.
		const childEnv = isWsl(env, platform, probes) ? wslChildEnv(env, [], probes) : undefined
		return new Win32PowerShellAdapter(powershell, childEnv, options.fallbackReason)
	}

	private async run(script: string): Promise<Buffer> {
		const result = await runCommandOrThrow(
			this.powershell,
			powerShellArguments(script),
			this.env ? { env: this.env } : {},
		)
		return result.stdout
	}

	async getDisplayGeometry(): Promise<DisplayGeometry> {
		const parsed = JSON.parse((await this.run(GEOMETRY_SCRIPT)).toString('utf8')) as {
			width: number
			height: number
			scaleFactor: number
			version?: string
		}
		this.version = parsed.version
		return { width: parsed.width, height: parsed.height, scaleFactor: parsed.scaleFactor }
	}

	private remember(screens: readonly DisplayInfo[] | DisplayInfo | undefined): void {
		if (screens) this.screens = [screens].flat()
	}

	private async windows(surfaces: boolean): Promise<readonly ListedWindow[]> {
		const output = await this.run(windowsScript(surfaces))
		const reply = JSON.parse(output.toString('utf8')) as { windows?: ListedWindow[] }
		return [reply.windows ?? []].flat()
	}

	/** Read only, for the rules about applications: this adapter offers no window actions. */
	async listWindows(): Promise<readonly WindowInfo[]> {
		return (await this.windows(false)).map((window) => ({
			id: window.id,
			title: window.title,
			app: window.app,
			pid: window.pid,
			bounds: { x: window.x, y: window.y, width: window.width, height: window.height },
			focused: window.focused,
			minimized: window.minimized,
		}))
	}

	/** Where every window is, for leaving applications out of a picture. */
	async listScreenAreas(): Promise<readonly ScreenArea[]> {
		return screenAreasOf(
			(await this.windows(true)).map((window) => ({
				processName: window.app,
				title: window.title,
				bounds: { x: window.x, y: window.y, width: window.width, height: window.height },
				minimized: window.minimized,
			})),
		)
	}

	async listDisplays(): Promise<readonly DisplayInfo[]> {
		if (!this.screens)
			this.remember(JSON.parse((await this.run(LIST_SCRIPT)).toString('utf8')).screens)
		return this.screens ?? []
	}

	/** Where the display an action names starts; the primary one starts at (0, 0). */
	private async originOf(id: string | undefined): Promise<Point> {
		if (id === undefined || id === PRIMARY) return { x: 0, y: 0 }
		const found = (await this.listDisplays()).find((d) => d.id === id)
		if (!found)
			throw new Error('That display is not connected any more. Take a new screenshot first.')
		return found
	}

	async execute(action: ComputerUseAction): Promise<ComputerUseResult> {
		const origin =
			action.type === 'screenshot' || !('display' in action)
				? { x: 0, y: 0 }
				: await this.originOf(action.display)
		const placed = (p: Point): Point => ({ x: p.x + origin.x, y: p.y + origin.y })
		switch (action.type) {
			case 'screenshot': {
				// A display that went away fails once; the list is then read afresh.
				const script = screenshotScript(action.display)
				const output = await this.run(script).catch((error: unknown) => {
					this.screens = undefined
					throw error
				})
				const parsed = JSON.parse(output.toString('utf8')) as {
					screens?: readonly DisplayInfo[]
					x: number
					y: number
					width: number
					height: number
					scaleFactor: number
					png: string
				}
				const data = Buffer.from(parsed.png, 'base64')
				const dims = decodePngDims(data)
				this.remember(parsed.screens)
				const id = action.display ?? PRIMARY
				const display: DisplayInfo = {
					id,
					x: parsed.x,
					y: parsed.y,
					width: parsed.width,
					height: parsed.height,
					scaleFactor: parsed.scaleFactor,
					primary: id === PRIMARY,
				}
				return {
					type: 'screenshot',
					result: { data, mimeType: 'image/png', width: dims.width, height: dims.height, display },
				}
			}
			case 'cursor_position': {
				const parsed = JSON.parse((await this.run(CURSOR_POSITION_SCRIPT)).toString('utf8')) as {
					x: number
					y: number
				}
				return {
					type: 'cursor_position',
					point: { x: parsed.x - origin.x, y: parsed.y - origin.y },
				}
			}
			case 'mouse_move':
				await this.run(mouseMoveScript(placed(action.to)))
				return { type: 'ok' }
			case 'mouse_click':
				await this.run(mouseClickScript(placed(action.at), action.button, action.count))
				return { type: 'ok' }
			case 'mouse_drag':
				await this.run(mouseDragScript(placed(action.from), placed(action.to), action.button))
				return { type: 'ok' }
			case 'scroll':
				await this.run(scrollScript(placed(action.at), action.direction, action.amount))
				return { type: 'ok' }
			case 'type_text':
				await this.run(typeTextScript(action.text))
				return { type: 'ok' }
			case 'key':
				await this.run(pressKeyScript(action.keys))
				return { type: 'ok' }
		}
	}
}

function decodePngDims(buffer: Buffer): { width: number; height: number } {
	if (buffer.length < 24) {
		throw new Error('Win32Adapter: screenshot buffer too small to contain PNG header')
	}
	return {
		width: buffer.readUInt32BE(16),
		height: buffer.readUInt32BE(20),
	}
}

/** For tests: the scripts as they are sent. */
export const _scripts = {
	typeText: typeTextScript,
	mouseDrag: mouseDragScript,
	screenshot: screenshotScript(),
	windows: windowsScript(true),
	geometry: GEOMETRY_SCRIPT,
}

---
'@namzu/cli': major
---

**Changed default:** signing in to Claude or ChatGPT at a local terminal now opens the browser and finishes by itself, instead of asking you to copy a code.

**To sign in with a code as before:** press `tab` on the sign-in screen, or run `namzu auth login claude --no-browser` or `namzu auth login codex --no-browser`.

- ChatGPT: before, you copied a one-time code into the web page. Now the browser opens ChatGPT's sign-in page and returns to Namzu, on port 1455 or 1457. The one-time code is one key away (tab on the sign-in screen, `c` then enter in `namzu auth login codex`) and is still what you get over SSH, without a terminal, with `--no-browser`, and when no browser can be started.
- Claude: before, Claude showed a code that you pasted back. Now the browser returns to Namzu on a local port. The code page is one key away in the same way, and is still what you get over SSH, without a terminal, with `--no-browser`, and when no browser can be started.

While Namzu waits for the browser you can also paste the whole address it ended on, or the code. Pasting the sign-in address itself or a stray word does not end the attempt. On Linux with no display, Namzu uses the code way, as over SSH.

**Not yet confirmed against the real services.** Neither browser sign-in has been tried with a real account from Namzu. In particular, it is not proven that Claude's server accepts a `localhost` return address for this client. If its page refuses, press tab (or type `c`) to use the code page.

Also:

- The sign-in address and the one-time code are drawn on their own, outside the frame, as a link where the terminal supports it. Ctrl+X copies the address (or the one-time code).
- Waiting for a one-time code now carries on through a dropped connection, HTTP 408, 429, 5xx and `slow_down` until the code expires, with longer pauses and a short note. One lost check used to end the sign-in. The final exchange of a code is still sent only once.
- Escape cancels at every step, and the next attempt starts clean.
- A ChatGPT sign-in may require device code sign-in to be switched on in your ChatGPT security settings for the one-time code to work; Namzu now says so.

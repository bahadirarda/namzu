# @namzu/desktop

## 0.8.105

### Patch Changes

- 9282d2b: When a newer engine is installed while Namzu is open, the app now switches to it by itself at the next quiet moment (no reply, question, background work, download or setup under way) and goes back to the previous engine, saying so once, if the new one does not start. Settings › About shows the engine that is running and, when a newer one is installed, offers "Use it now".

## 0.8.104

### Patch Changes

- 77bba67: The Decision model section lists "OpenAI (your API key)" among the services you can connect through an API. The model and key are optional: a key Namzu already holds for OpenAI is reused.
- 77bba67: Settings, Models, Decision model gains "Through your subscription", listing the subscriptions you are signed in with (the ChatGPT plan), and the computer-use offer asks "Use your ChatGPT plan for quick decisions?" when one is signed in, with no machine check. Both appear only when the engine declares it. Using the plan is tested first and saved only when it answers, and Settings shows a pause for the conversation in front.

## 0.8.103

### Patch Changes

- a4a0d81: The first time computer use runs with no decision model connected, a card above the message box offers to set up a faster helper model on this computer: Yes, check this computer, Not now or Don't ask again. Yes shows what was found about the computer, then uses a model already there or asks before downloading one, with its size, and tests it. The new setting "Offer a faster helper model" is under Computer use.
- a4a0d81: Settings, Computer use now has "Model for computer use" ("Same as the conversation" by default; "auto" uses the provider's fast model for the screen steps) and "Suggest a faster model".
- a7a37dc: Computer-use frames shown in Desktop are sent as JPEG only to an app that says it can show one (`namzu/computer-frame-jpeg`); an older app keeps getting PNG frames. The SDK computer-use tool takes a new optional `observationFormat` for the picture its `onObservation` receives; it follows `screenshotFormat` when absent, so nothing changes for existing callers.
- a7a37dc: Settings lists "Smaller screenshots" under Computer use.
- a7a37dc: Settings, Models now has a Decision model section: choose Through an API, On this computer or Off. For an API, pick OpenRouter, Azure AI Foundry or your own address and give the key once. On this computer lists the models found and the ones Namzu recommends for your machine, with size and licence, a Get button that asks first and shows the size, and a Use button. Test says in plain words how the connection went, including when a server returns no probabilities. Switches turn each use on or off. A connected decision model also appears as a Ready row on the first page.
- 354a64f: Settings groups each sit in one card with the title above it, a small undo icon appears beside a value only when it differs from its default, short choices (start-up, terminal, Decision model place) are one segmented toggle, and a search result pulses its row twice when you land on it.
- 354a64f: "Set it up for me" now agrees across the terminal and the app: a decision model reached over HTTP at an address on this computer counts as running on this computer in both, the app takes its waiting limits from the engine instead of keeping its own copy, and cancelling the job while a check is running saves nothing and leaves your decision model as it was.
- 354a64f: The first computer-use offer and Settings, Models, Decision model have a "Set it up for me" button when no model server is found. It opens a conversation titled "Set up the local decision model" that asks before every command, even if your default is Full access, and shows "Setting up in a conversation…" with "Open the conversation", "Check it" and "Cancel". When the model appears on this computer it is connected and tested, and one line says how fast it answers. If you connected another decision model while it worked, it asks "Found Kev 4B on this computer. Use it?" instead of replacing yours. The watch stops after 30 minutes. If the model connects but the test does not answer, the line says so and to try the test again in Settings. If the setup does not finish you see why, that nothing was changed in Namzu, and "Open the conversation", "Try again" and "Use an API model instead".
- Updated dependencies [a4a0d81]
- Updated dependencies [a7a37dc]
- Updated dependencies [a7a37dc]
- Updated dependencies [a7a37dc]
  - @namzu/sdk@89.1.0
  - @namzu/computer-use@4.14.0

## 0.8.102

### Patch Changes

- 430f975: No coloured borders on focus or selection; keyboard focus shows as a soft background

## 0.8.101

### Patch Changes

- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- f3325f4: The app's internal id is now `ai.namzu.desktop` (installer and Windows notification identity). The installer keeps the install key it always used, so an installed copy upgrades in place: same uninstall entry, same folder, same shortcuts, and your conversations and settings stay where they were. The install smoke now checks this by installing the published 0.8.100 installer and running the new one over it.
- f3325f4: The Windows helper download address and the folder-trust help link point at github.com/bahadirarda/namzu, and the Desktop updater accepts an environment GitHub feed only for `bahadirarda/namzu`. Nothing is downloaded or changed for existing installs.
- 3c72d68: Namzu now answers "What can you do?" and other simple questions in plain words. The assistant introduces itself by what it does for the person in the app they are using, and the SDK's coding-agent doctrine gains a short "Talking to people" block (a simple question gets one to three sentences, a longer answer opens with the one thing to know), placed before the working rules and absent from sub-agents. In Desktop, the "What can you do?" starter now puts exactly that question in the box instead of adding a stray full stop. Nothing to change in your code; text that was written to override these prompt lines can drop them.
- c78c455: The project panel's header keeps its expand and close buttons together at the right edge, level with the Threads and Context tabs, instead of leaving the expand button floating in the middle.
- 4948a77: Projects sits right under Search in the sidebar, and right after Search in the collapsed rail.
- d220353: Fixed two ways a slow start could pull you back. Choosing a folder, or opening a project from the sidebar, while the last tab was still being restored no longer lets that restore take the screen again afterwards. Another project connecting no longer wakes the "folder can't be found" page of a project whose folder is still gone. Nothing changes for a normal start.
- 1b5b644: While Namzu is using your computer, the tray icon menu and a new Computer menu in the app menu offer "Stop computer use" (one entry per conversation using it, plus "Stop all computer use" when there are several). It stops the conversation the way the Stop button in the working pill does, and the entries are gone when nothing is using the computer. Nothing to change.
- c30aa13: Settings, Usage now shows what your conversations cost: a Cost or Tokens view over 7 days, 30 days, 90 days or a year, a chart by day and provider, and a breakdown by model, conversation, project or day. A model with no known price says "Price not known" instead of showing zero, and a note says the figures are an estimate from list prices.
- 92bacfc: The window buttons on Windows sit on the same colour as the top bar
- Updated dependencies [dad08bf]
- Updated dependencies [6d35043]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [3c72d68]
- Updated dependencies [c30aa13]
  - @namzu/computer-use@4.13.2
  - @namzu/sdk@89.0.0

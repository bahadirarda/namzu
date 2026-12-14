# @namzu/desktop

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

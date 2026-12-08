---
'@namzu/sdk': patch
---

Auto mode no longer blocks a call as unreadable when the provider stops the closer look partway. The closer look is no longer asked to write its reasoning out in the answer (the Anthropic service stops such answers), and when it still ends refused or with no verdict it is asked once more for the verdict alone. Text from a refused answer is never read for a verdict, and a second failure still blocks. A block now carries an optional `refusalCategory`. Nothing to change on your side.

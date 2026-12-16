# Desktop work indicator

![Namzu showing activity in Notes, a pause between steps, and an approval request](namzu-indicator.png)

The [Desktop indicator](../../../packages/desktop/src/main/working-pill-page.ts) stays above the active app. The circular Stop button targets the conversation that started the task, including when another model runs the screen steps.

| State | What appears |
| --- | --- |
| Working | A mint mark, the application and a short action. |
| Thinking | A blue mark after 1.5 seconds without a new step. This reflects the gap between steps. |
| Waiting for you | An amber mark and the permission question. The action buttons remain available when long text scrolls. |

The preview shows the actual indicator page rendered with sample events in a local browser.

## Visual reference

<img src="working-indicator-reference.png" width="406" alt="Supplied reference screenshot showing a blue floating icon above a dark activity label and a circular Stop button">

The original still informed the stacked layout, short label and Stop control. The pixel initial, state colors and approval panel are Namzu design choices. Neither image is loaded by the application.

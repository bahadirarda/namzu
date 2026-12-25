# Desktop work indicator

![Namzu showing activity in Notes, a pause between steps, and an approval request](namzu-indicator.png)

The [Desktop indicator](../../../packages/desktop/src/main/working-pill-page.ts) stays above the active app. The circular Stop button targets the conversation that started the task, including when another model runs the screen steps.

| State | What appears |
| --- | --- |
| Working | A mint mark, the application and a short action. |
| Thinking | A blue mark after 1.5 seconds without a new step. This reflects the gap between steps. |
| Waiting for you | An amber mark and the permission question. The action buttons remain available when long text scrolls. |

The preview shows the actual indicator page rendered with sample events in a local browser. The application does not load the image.

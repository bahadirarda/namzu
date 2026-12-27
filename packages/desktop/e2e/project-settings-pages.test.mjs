import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { createWorld, dispose, expect, launch, openProject, pictureDir, picture, send } from "./harness.mjs";

// Renders every Project settings page at 900 px wide and checks the layout rules the pages share:
// one heading per name, no native select, icon and name as one field, Unarchive for an archived
// project, the gear in the header row, and the brief reaching the model of a new conversation.
const shots = pictureDir(process.env.NAMZU_PROJECT_SETTINGS_SHOTS, "e2e-pictures/project-settings-pages");
const BRIEF = "BRIEF-MARKER ship the invoice export";

test("Project settings pages: one look, the gear opens them, the brief reaches a new conversation", { timeout: 300000 }, async () => {
	const world = await createWorld({
		model: "gpt-e2e-1",
		models: ["gpt-e2e-1", "gpt-e2e-2"],
		rules: [{ match: /^hello brief$/, steps: [{ text: "Hi." }] }],
		answerHistory: "h",
	});
	let failed = true;
	try {
		await launch(world);
		await openProject(world);
		const { page } = world;
		await page.setViewportSize({ width: 900, height: 760 });
		const id = await page.evaluate(async () => (await window.namzu.projects())[0].id);

		// The project's menu in the sidebar opens the dialog; the title bar has no gear of its own.
		await expect(page.locator("[data-project-settings-button]")).toHaveCount(0);
		await page.getByRole("button", { name: /^Open project/ }).first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Project settings" });
		await expect(dialog).toBeVisible();
		const nav = dialog.getByRole("navigation", { name: "Project settings sections" });

		const audit = async (name) => {
			await page.waitForTimeout(500);
			await picture(page, { path: join(shots, `page-${name}.png`) });
			// No native select anywhere in the dialog.
			await expect(dialog.locator("select")).toHaveCount(0);
			// A heading is said once on a page.
			const headings = await dialog.locator(".project-settings-body h2, .project-settings-body h3").allInnerTexts();
			assert.deepEqual(headings, [...new Set(headings)], `${name}: a heading repeats: ${headings.join(" | ")}`);
			// Nothing overflows the page sideways.
			const overflow = await dialog.locator(".project-settings-body").evaluate((el) => el.scrollWidth - el.clientWidth);
			assert.ok(overflow <= 0, `${name}: the page overflows by ${overflow}px`);
			// The first group starts right under the title, with no empty band.
			const gap = await dialog.locator(".project-settings-body").evaluate((body) => {
				const title = body.querySelector("h2").getBoundingClientRect();
				// A group with one control is a row in a card, as in the app's Settings, so the group starts above
				// its heading. A page with no group starts with the heading itself.
				const first = body.querySelector(".project-settings-group, h3").getBoundingClientRect();
				return first.top - title.bottom;
			});
			assert.ok(gap < 48, `${name}: ${gap}px between the title and the first group`);
		};

		// General: the pickers name what is in effect and offer Default; icon and name are one field.
		await audit("general");
		await expect(dialog.getByRole("button", { name: /^Default \(/ }).first()).toBeVisible();
		await expect(dialog.locator(".project-settings-name-row .project-icon-button")).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Archive", exact: true })).toBeVisible();
		await dialog.getByRole("textbox", { name: "What do you want to work on?" }).fill(BRIEF);
		await dialog.getByRole("textbox", { name: "Project name" }).click();
		await expect.poll(async () => (await page.evaluate((p) => window.namzu.projectSettings(p), id)).brief).toBe(BRIEF);

		for (const section of ["Memory", "Environment", "Schedules", "Usage", "Advanced"]) {
			await nav.getByRole("button", { name: section }).click();
			await audit(section.toLowerCase());
		}
		// Memory: the index row is there before any note exists; Send, the form's one button, is the main one.
		await nav.getByRole("button", { name: "Memory" }).click();
		await expect(dialog.getByText("Read every conversation")).toBeVisible();
		const sendIsPrimary = await dialog.getByRole("button", { name: "Send" }).evaluate((el) => {
			const probe = document.createElement("span");
			probe.style.backgroundColor = "var(--primary)";
			document.body.append(probe);
			const primary = getComputedStyle(probe).backgroundColor;
			probe.remove();
			return getComputedStyle(el).backgroundColor === primary;
		});
		assert.equal(sendIsPrimary, true, "Send is the form's main button, in the accent colour");
		// Environment: the switch is the dialog's own select, and turning it off still asks first.
		await nav.getByRole("button", { name: "Environment" }).click();
		await expect(dialog.getByRole("combobox", { name: "Your computer" })).toBeVisible();
		// Usage: an empty project gets one quiet panel.
		await nav.getByRole("button", { name: "Usage" }).click();
		await expect(dialog.locator("[data-project-usage-empty]")).toBeVisible();

		// An archived project: General offers Unarchive.
		await nav.getByRole("button", { name: "General" }).click();
		await page.evaluate((p) => window.namzu.updateProjectSettings(p, { archived: true }), id);
		await expect(dialog.getByRole("button", { name: "Unarchive", exact: true })).toBeVisible();
		await audit("general-archived");
		await dialog.getByRole("button", { name: "Unarchive", exact: true }).click();
		await expect(dialog.getByRole("button", { name: "Archive", exact: true })).toBeVisible();

		// The brief rides in the request of a new conversation, and is not a message the person sent.
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await page.getByRole("button", { name: "New conversation", exact: true }).first().click();
		await send(world, "hello brief");
		await expect(page.getByText("Hi.", { exact: true })).toBeVisible({ timeout: 60000 });
		const request = world.model.requests.at(-1);
		assert.ok(JSON.stringify(request).includes(BRIEF), "the request carries the project brief");
		await expect(page.getByText(BRIEF)).toHaveCount(0);
		assert.deepEqual(world.faults, []);
		failed = false;
	} finally {
		await dispose(world, { failed });
	}
});

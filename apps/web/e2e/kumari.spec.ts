import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { waitForOfflineCopy } from "./helpers";
import { t } from "./i18n";

/**
 * Kumari's journey from BUILD_PROMPT.md: a mother in Kuruwita needs an income certificate
 * for her daughter's scholarship. Every step finds things by role and accessible name, in
 * the citizen's own language, so the test also proves those names exist.
 *
 * The agent service runs in offline mode (no keys), so the answers are deterministic.
 */

const PROCEDURE = "income-certificate";
const QUESTION = "mata income certificate ekak ona duwage scholarship ekata";
// Synthetic, valid-format new NIC: born 1985, day 678 = 178 + 500, so a woman born 27 June.
const NIC = "198567812345";

/** axe on WCAG 2.0/2.1 A and AA rules; serious and critical findings fail the journey. */
async function expectNoSeriousA11yIssues(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const blocking = violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
  expect(blocking, `axe on ${where}`).toEqual([]);
}

test.describe.configure({ mode: "serial" });

test("Kumari gets her daughter's income certificate form and Visit pack", async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });

  // --- Home, in Sinhala ---------------------------------------------------------------
  await page.goto("/");
  await page.getByRole("radio", { name: t("si", "lang.siFull") }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "si");
  await expect(page.getByRole("heading", { level: 1, name: t("si", "home.title") })).toBeVisible();
  await expectNoSeriousA11yIssues(page, "Home");

  // --- Ask in Singlish ----------------------------------------------------------------
  const ask = page.getByRole("textbox", { name: t("si", "home.askLabel") });
  await ask.fill(QUESTION);
  await ask.press("Enter");
  await page.waitForURL("**/ask");

  const answer = page.getByRole("article", { name: "ආදායම් සහතිකය" });
  await expect(answer).toBeVisible({ timeout: 30_000 });
  await expect(answer.getByText(QUESTION)).toHaveCount(0); // the answer, not her own bubble
  await expect(answer.getByText(`${t("si", "chat.source")}:`)).toBeVisible();
  await expect(answer.getByRole("heading", { name: t("si", "answer.checklistTitle") })).toBeVisible();
  await expect(answer.getByRole("button", { name: t("si", "chat.readAloud") })).toBeVisible();
  await expectNoSeriousA11yIssues(page, "Ask with an answer");

  // --- The procedure page: tick the checklist ----------------------------------------
  await answer.getByRole("link", { name: t("si", "answer.seeFullChecklist") }).click();
  await page.waitForURL(`**/procedures/${PROCEDURE}`);
  await expect(page.getByRole("heading", { level: 1, name: "ආදායම් සහතිකය" })).toBeVisible();

  const docs = page.getByRole("main").getByRole("checkbox");
  const total = await docs.count();
  expect(total).toBeGreaterThan(2);
  await docs.nth(0).click();
  await docs.nth(1).click();
  await expect(docs.nth(0)).toHaveAttribute("aria-checked", "true");
  await expect(docs.nth(1)).toHaveAttribute("aria-checked", "true");
  const progress = t("si", "home.continueProgress", { done: 2, total });
  await expect(page.getByText(progress)).toBeVisible();
  await expectNoSeriousA11yIssues(page, "procedure page");

  // Progress lives on the phone, so it survives a reload.
  await page.reload();
  await expect(docs.nth(0)).toHaveAttribute("aria-checked", "true");
  await expect(docs.nth(1)).toHaveAttribute("aria-checked", "true");
  await expect(docs.nth(2)).toHaveAttribute("aria-checked", "false");
  await expect(page.getByText(progress)).toBeVisible();

  // --- Profile: consent, then her details; the NIC gives date of birth and gender ----
  await page.goto("/profile");
  await page.getByRole("button", { name: t("si", "consent.accept") }).click();
  await page.getByRole("textbox", { name: t("si", "profile.fullNameEn") }).fill("Kumari Perera");
  await page.getByRole("textbox", { name: t("si", "profile.fullNameSi") }).fill("කුමාරි පෙරේරා");
  await page.getByRole("textbox", { name: t("si", "profile.nameWithInitials") }).fill("K. Perera");
  await page.getByRole("textbox", { name: t("si", "profile.nic") }).fill(NIC);
  await expect(page.getByText(t("si", "profile.dob"), { exact: true })).toBeVisible();
  await expect(page.getByText(/1985/)).toBeVisible();
  await expect(page.getByText(t("si", "profile.female"), { exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: t("si", "profile.addressSi") }).fill("12, පන්සල පාර, කුරුවිට");
  await page.getByRole("textbox", { name: t("si", "profile.addressEn") }).fill("12, Temple Road, Kuruwita");
  const gn = page.getByRole("combobox", { name: t("si", "profile.gnDivision") });
  await expect(gn.locator("option")).not.toHaveCount(1); // GN divisions arrive from the API
  await gn.selectOption({ index: 1 });
  await page.getByRole("textbox", { name: t("si", "profile.phone") }).fill("0771234567");
  await page.getByRole("textbox", { name: t("si", "profile.occupation") }).fill("Seamstress");
  await page.getByRole("button", { name: t("si", "profile.save") }).click();
  await expect(page.getByRole("status").filter({ hasText: t("si", "profile.saved") })).toBeVisible();

  // --- The official form: confirm, preview, download --------------------------------
  await page.goto(`/procedures/${PROCEDURE}`);
  // The main button (the checklist item has its own link to the same form).
  await page.getByRole("link", { name: t("si", "form.getForm") }).and(page.locator(`a[href="/forms/${PROCEDURE}"]`)).click();
  await page.waitForURL(`**/forms/${PROCEDURE}`);
  const confirmAll = page.getByRole("checkbox", { name: t("si", "form.confirmAll") });
  await expect(confirmAll).toBeVisible({ timeout: 30_000 });
  // AI-suggested values wait for her "this is correct" before the form can be printed.
  const looksRight = page.getByRole("button", { name: t("si", "form.looksRight") });
  while ((await looksRight.count()) > 0) await looksRight.first().click();
  await confirmAll.check();
  // From the keyboard: the ready screen takes focus, so a screen reader announces it.
  const previewButton = page.getByRole("button", { name: new RegExp(`^${t("si", "form.preview")}`) });
  await previewButton.focus();
  await page.keyboard.press("Enter");

  const readyHeading = page.getByRole("heading", { level: 1, name: t("si", "form.readyTitle") });
  await expect(readyHeading).toBeVisible({ timeout: 30_000 });
  await expect(readyHeading).toBeFocused();
  const preview = page.getByRole("img", { name: t("si", "form.previewAlt") });
  await expect(preview).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  await expectNoSeriousA11yIssues(page, "form preview");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: t("si", "form.download") }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const pdf = await readFile(await download.path());
  expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect(pdf.length).toBeGreaterThan(1000);

  // --- Visit pack with a QR for the officer ------------------------------------------
  await page.getByRole("link", { name: t("si", "form.visitPack") }).click();
  await page.waitForURL(`**/visit-pack/${PROCEDURE}`);
  await expect(page.getByRole("heading", { level: 1, name: "ආදායම් සහතිකය" })).toBeVisible();
  const qr = page.getByRole("img", { name: t("si", "visitPack.scanMe") });
  await expect(qr).toBeVisible();
  await expect(qr).toHaveAttribute("src", /^data:image\/png/);
  await expectNoSeriousA11yIssues(page, "Visit pack");

  // --- No connection at the office: the Visit pack still opens ----------------------
  await waitForOfflineCopy(page, `/visit-pack/${PROCEDURE}`);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "ආදායම් සහතිකය" })).toBeVisible();
  await expect(page.getByRole("img", { name: t("si", "visitPack.scanMe") })).toBeVisible();
  await context.setOffline(false);

  // --- Switch to Tamil ----------------------------------------------------------------
  await page.getByRole("radio", { name: t("ta", "lang.taFull") }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ta");
  await expect(page.getByRole("heading", { level: 1, name: "வருமானச் சான்றிதழ்" })).toBeVisible();
  await expect(page.getByRole("article").getByText(t("ta", "visitPack.title"), { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: t("ta", "visitPack.scanMe") })).toBeVisible();

  // --- Out of scope: an honest decline, not a guess ---------------------------------
  await page.goto("/ask");
  await expect(page.getByRole("heading", { level: 1, name: t("ta", "chat.title") })).toBeVisible();
  const composer = page.getByRole("textbox", { name: t("ta", "home.askLabel") });
  await composer.fill("passport");
  await composer.press("Enter");
  const decline = page.getByRole("article", { name: t("ta", "chat.declineTitle") });
  await expect(decline).toBeVisible({ timeout: 30_000 });
  await expect(decline.getByText(/1919/).first()).toBeVisible();
  await expect(decline.getByRole("link", { name: t("ta", "chat.call1919") })).toHaveAttribute("href", "tel:1919");
  await expect(page.getByRole("article", { name: "வருமானச் சான்றிதழ்" })).toHaveCount(0);
});

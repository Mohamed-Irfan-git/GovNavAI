import { expect, test, type Locator, type Page } from "@playwright/test";
import { t } from "../e2e/i18n";

/**
 * Kumari's journey (Singlish question → Sinhala answer → checklist → profile → filled form
 * → request letter → Visit pack), plus Tamil, the offices map and the agent trace, captured
 * for the README. Synthetic persona only: never type real citizen data here.
 */

const OUT = "../../docs/screenshots";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const NIC = "198567812345"; // synthetic, valid format (a woman born 27 June 1985)

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 82 });
}

/** Scroll so ``el`` starts near the top (below the sticky header), then capture. */
async function shotAt(page: Page, el: Locator, name: string) {
  await page.waitForTimeout(1500); // let the chat's own scroll-to-latest finish first
  await el.evaluate((node) => {
    node.scrollIntoView({ block: "start" });
    window.scrollBy(0, -96); // pages scroll the window under a sticky header; the chat log ignores this
  });
  await page.waitForTimeout(400);
  await shot(page, name);
}

test.use({ viewport: PHONE, deviceScaleFactor: 2 });

test("README screenshots", async ({ page, browser }) => {
  // --- 1. Home in Sinhala ---------------------------------------------------------------
  await page.goto("/");
  await page.getByRole("radio", { name: t("si", "lang.siFull") }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("si", "home.title") })).toBeVisible();
  await shot(page, "01-home");

  // --- 2. A Singlish question, answered in Sinhala ---------------------------------------
  const ask = page.getByRole("textbox", { name: t("si", "home.askLabel") });
  await ask.fill("mata income certificate ekak ona duwage scholarship ekata");
  await ask.press("Enter");
  await page.waitForURL("**/ask");
  const answer = page.getByRole("article", { name: "ආදායම් සහතිකය" });
  await expect(answer).toBeVisible({ timeout: 90_000 });
  await shotAt(page, page.getByText("mata income certificate ekak ona duwage scholarship ekata").last(), "02-answer");

  // --- 3. The service page: steps, checklist ---------------------------------------------
  await answer.getByRole("link", { name: t("si", "answer.seeFullChecklist") }).click();
  await page.waitForURL("**/procedures/income-certificate");
  const docs = page.getByRole("main").getByRole("checkbox");
  await expect(docs.first()).toBeVisible();
  if ((await docs.nth(0).getAttribute("aria-checked")) !== "true") await docs.nth(0).click();
  if ((await docs.nth(1).getAttribute("aria-checked")) !== "true") await docs.nth(1).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "03-service");

  // --- 4. Profile: the NIC fills in date of birth and sex --------------------------------
  await page.goto("/profile");
  const accept = page.getByRole("button", { name: t("si", "consent.accept") });
  if (await accept.isVisible().catch(() => false)) await accept.click();
  await page.getByRole("textbox", { name: t("si", "profile.fullNameEn") }).fill("Kumari Perera");
  await page.getByRole("textbox", { name: t("si", "profile.fullNameSi") }).fill("කුමාරි පෙරේරා");
  await page.getByRole("textbox", { name: t("si", "profile.nameWithInitials") }).fill("K. Perera");
  await page.getByRole("textbox", { name: t("si", "profile.nic") }).fill(NIC);
  await page.getByRole("textbox", { name: t("si", "profile.addressSi") }).fill("12, පන්සල පාර, කුරුවිට");
  await page.getByRole("textbox", { name: t("si", "profile.addressEn") }).fill("12, Temple Road, Kuruwita");
  const gn = page.getByRole("combobox", { name: t("si", "profile.gnDivision") });
  await expect(gn.locator("option")).not.toHaveCount(1);
  await gn.selectOption({ index: 1 });
  await page.getByRole("textbox", { name: t("si", "profile.phone") }).fill("0771234567");
  await page.getByRole("textbox", { name: t("si", "profile.occupation") }).fill("Seamstress");
  await page.getByRole("button", { name: t("si", "profile.save") }).click();
  await expect(page.getByRole("status").filter({ hasText: t("si", "profile.saved") })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "04-profile");

  // --- 5. The official form, filled from the profile -------------------------------------
  await page.goto("/forms/income-certificate");
  const confirmAll = page.getByRole("checkbox", { name: t("si", "form.confirmAll") });
  await expect(confirmAll).toBeVisible({ timeout: 90_000 });
  await shotAt(page, page.getByRole("heading", { name: t("si", "form.autofill") }), "05-form");

  // --- 6. Print-ready preview ----------------------------------------------------------
  const looksRight = page.getByRole("button", { name: t("si", "form.looksRight") });
  while ((await looksRight.count()) > 0) await looksRight.first().click();
  await confirmAll.check();
  await page.getByRole("button", { name: new RegExp(`^${t("si", "form.preview")}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("si", "form.readyTitle") })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("img", { name: t("si", "form.previewAlt") })).toHaveAttribute("aria-busy", "false", {
    timeout: 90_000,
  });
  await shot(page, "06-form-ready");

  // --- 7. A request letter for a service with no official form ---------------------------
  await page.goto("/letters/character-certificate");
  await page.getByRole("textbox", { name: t("si", "letter.purpose") }).fill("විදේශ රැකියාවකට අයදුම් කිරීමට");
  await page.getByRole("button", { name: t("si", "letter.write") }).click();
  const subject = page.getByRole("textbox", { name: t("si", "letter.subject") });
  await expect(subject).toBeVisible({ timeout: 90_000 });
  await shotAt(page, page.getByText(t("si", "letter.sourceAi")).or(page.getByText(t("si", "letter.sourceTemplate"))).first(), "07-letter");

  // --- 8. Visit pack with the counter QR -----------------------------------------------
  await page.goto("/visit-pack/income-certificate");
  await expect(page.getByRole("img", { name: t("si", "visitPack.scanMe") })).toBeVisible({ timeout: 60_000 });
  await shot(page, "08-visit-pack");

  // --- 9. Tamil ----------------------------------------------------------------------------
  await page.getByRole("radio", { name: t("ta", "lang.taFull") }).click();
  await page.goto("/ask");
  const newChat = page.getByRole("button", { name: t("ta", "chat.newChat") });
  if (await newChat.isVisible().catch(() => false)) await newChat.click();
  const composer = page.getByRole("textbox", { name: t("ta", "home.askLabel") });
  await composer.fill("என் மகளின் புலமைப்பரிசிலுக்கு வருமானச் சான்றிதழ் வேண்டும்");
  await composer.press("Enter");
  const tamil = page.getByRole("article", { name: "வருமானச் சான்றிதழ்" });
  await expect(tamil).toBeVisible({ timeout: 90_000 });
  await shotAt(page, page.getByText("என் மகளின் புலமைப்பரிசிலுக்கு வருமானச் சான்றிதழ் வேண்டும்").last(), "09-tamil");

  // --- 10–11. Desktop: the agent trace and the offices map -------------------------------
  const desk = await browser.newPage({ viewport: DESKTOP, deviceScaleFactor: 1.5, locale: "en-GB", timezoneId: "Asia/Colombo" });
  await desk.goto("/");
  await desk.getByRole("radio", { name: t("en", "lang.enFull") }).click();
  const deskAsk = desk.getByRole("textbox", { name: t("en", "home.askLabel") });
  await deskAsk.fill("My NIC was lost. How do I get a new one?");
  await deskAsk.press("Enter");
  await desk.waitForURL("**/ask");
  const nicAnswer = desk.getByRole("article").filter({ has: desk.getByText(t("en", "chat.howMade")) }).last();
  await expect(nicAnswer).toBeVisible({ timeout: 90_000 });
  await shotAt(desk, desk.getByText("My NIC was lost. How do I get a new one?").last(), "10-desktop-chat");
  // The agent trace: Model Armor, retrieval, the Gemini router and the grounded answer.
  const trace = nicAnswer.locator("details").last();
  await trace.locator("summary").click();
  await trace.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await trace.screenshot({ path: `${OUT}/12-agent-trace.jpg`, type: "jpeg", quality: 88 });

  await desk.goto("/offices");
  await expect(desk.locator(".gm-style")).toBeVisible({ timeout: 60_000 });
  await desk.waitForTimeout(2500); // map tiles
  await shot(desk, "11-offices-map");
  await desk.close();
});

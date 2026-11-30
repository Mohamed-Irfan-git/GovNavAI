import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { PROCEDURE } from "./helpers";

const CITIZEN = [
  "/",
  "/ask",
  "/procedures",
  `/procedures/${PROCEDURE}`,
  `/forms/${PROCEDURE}`,
  "/profile",
  "/requests",
  `/visit-pack/${PROCEDURE}`,
  "/offices",
  "/offices/district-secretariat-ratnapura",
  "/offline",
];
const OFFICER = ["/officer", "/officer/counter", "/officer/procedures", "/officer/insights", "/officer/form-studio"];

/** Controls smaller than the minimum (inline text links are exempt, as in WCAG 2.5.8). */
async function smallTargets(page: Page, min: number): Promise<string[]> {
  return page.evaluate((minSize) => {
    const out: string[] = [];
    const sel = "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=radio], [role=checkbox]";
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest(".sr-only")) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || (el.tagName === "A" && style.display === "inline")) continue;
      if (r.width < minSize - 0.5 || r.height < minSize - 0.5) {
        const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40);
        out.push(`${el.tagName.toLowerCase()} "${name}" ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return out;
  }, min);
}

async function axe(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
}

for (const width of [375, 1280]) {
  test.describe(`accessibility at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    for (const path of [...CITIZEN, ...OFFICER]) {
      test(`${path} has no axe violations and large tap targets`, async ({ page }) => {
        await page.goto(path, { waitUntil: "networkidle" });
        expect(await axe(page)).toEqual([]);
        // 48px for citizens; the officer console's dense tables may use 44px.
        expect(await smallTargets(page, path.startsWith("/officer") ? 44 : 48)).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      });
    }
  });
}

// The default run above is Sinhala at A. Long Tamil words, English labels and the larger
// text sizes change every width, so each language and size gets the layout checks too.
for (const lang of ["si", "ta", "en"] as const) {
  for (const scale of ["md", "lg", "xl"] as const) {
    test(`${lang} at text size ${scale}: no sideways scroll and 48px targets at 320 and 375px`, async ({ page, context, baseURL }) => {
      test.setTimeout(240_000);
      await context.addCookies([
        { name: "govnav-lang", value: lang, url: baseURL ?? "http://localhost:3100" },
        { name: "govnav-text", value: scale, url: baseURL ?? "http://localhost:3100" },
      ]);
      const problems: string[] = [];
      for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 800 });
        for (const path of CITIZEN) {
          await page.goto(path, { waitUntil: "networkidle" });
          await expect(page.locator("html")).toHaveAttribute("data-text-scale", scale);
          const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
          if (scroll > width) problems.push(`${width}px ${path}: page is ${scroll}px wide`);
          for (const small of await smallTargets(page, 48)) problems.push(`${width}px ${path}: ${small}`);
        }
      }
      expect(problems).toEqual([]);
    });
  }
}

test("an answer card has read-aloud and passes axe", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto("/ask");
  const box = page.getByRole("search").getByRole("textbox");
  await box.fill("How do I get a copy of my birth certificate?");
  await box.press("Enter");
  const card = page.getByRole("article").first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card.getByRole("button", { name: /read aloud|කියවන්න|படி|ශබ්ද|உரக்க/i })).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

test("text size and language persist across screens", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.getByRole("radio", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByRole("radio", { name: "Larger text" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-text-scale", "lg");
  for (const path of ["/procedures", `/procedures/${PROCEDURE}`, "/offices", "/officer"]) {
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("data-text-scale", "lg");
  }
});

test("the skip link moves focus to the main content", async ({ page }) => {
  await page.goto("/procedures");
  await page.keyboard.press("Tab");
  await expect(page.locator('a[href="#main"]')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
  await expect(page.locator("main#main")).toBeFocused();
});

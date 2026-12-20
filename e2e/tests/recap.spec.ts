import { expect, type Page, test } from '@playwright/test';
import { test as walletTest } from './fixtures.js';
import { waitForHydration } from './helpers.js';

// Recap fixtures from e2e/seed.sql: the E2E Test DRep with every card (10),
// and a registered but inactive DRep with the four fixed cards only.
// These tests use the plain Playwright test, so no wallet is injected.
const FULL = '/recap/2026/e2e-test-drep/';
const INACTIVE = '/recap/2026/e2e-inactive-drep/';

const card = (page: Page) => page.locator('.recap-card').last();

async function toSummary(page: Page, presses: number) {
  for (let i = 0; i < presses; i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('.recap-card[data-card="summary"]')).toBeVisible();
}

test('the recap opens on the intro and the arrow keys reach the summary', async ({ page }) => {
  await page.goto(FULL);
  await expect(page.getByRole('heading', { name: "E2E Test DRep's 2026 in Cardano governance" })).toBeVisible();
  await expect(page).toHaveTitle(/E2E Test DRep's 2026 in Cardano governance/);
  // The payload was stored under an older name, the page shows the live one.
  await expect(page.getByText('E2E Stored Name')).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/og\/recap\/2026\/e2e-test-drep\.png\?v=/);
  await toSummary(page, 9);
  // Quick key presses still leave every bar full on the last card.
  await page.waitForTimeout(500);
  const fills = await page.locator('.recap-bars b').evaluateAll((bs) => bs.map((b) => b.clientWidth === b.parentElement?.clientWidth));
  expect(fills).toEqual(Array(10).fill(true));
  await expect(card(page).getByRole('link', { name: 'Share on X' })).toHaveAttribute('href', /^https:\/\/x\.com\/intent\/post\?text=/);
  await expect(card(page).getByRole('link', { name: 'Download image' })).toHaveAttribute('href', /\.png\?v=.+&download=1$/);
});

test('the story moves on by itself and on a tap of the right side', async ({ page }) => {
  await page.goto(FULL);
  await waitForHydration(page);
  await expect(page.locator('.recap-card[data-card="intro"]')).toBeVisible();
  // About 6.5 s per card.
  await expect(page.locator('.recap-card[data-card="votes"]')).toBeVisible({ timeout: 9_000 });
  await page.getByRole('button', { name: 'Next card' }).click();
  await expect(page.locator('.recap-card[data-card="participation"]')).toBeVisible();
  await page.getByRole('button', { name: 'Previous card' }).click();
  await expect(page.locator('.recap-card[data-card="votes"]')).toBeVisible();
});

test('space pauses the story and resumes it', async ({ page }) => {
  await page.goto(FULL);
  await waitForHydration(page);
  await expect(page.locator('.recap-card[data-card="intro"]')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.locator('.recap-stage [aria-live="polite"]')).toHaveText('Card 1 of 10, paused');
  await page.waitForTimeout(8_000);
  await expect(page.locator('.recap-card[data-card="intro"]')).toBeVisible();
  await page.keyboard.press('k');
  await expect(page.locator('.recap-card[data-card="votes"]')).toBeVisible({ timeout: 9_000 });
  await expect(page.locator('.recap-stage [aria-live="polite"]')).toHaveText('Card 2 of 10');
});

test('the keyboard reaches the summary through the next zone, focus stays in the story', async ({ page }) => {
  await page.goto(FULL);
  await waitForHydration(page);
  await page.getByRole('button', { name: 'Next card' }).focus();
  for (let i = 0; i < 9; i++) await page.keyboard.press('Enter');
  await expect(page.locator('.recap-card[data-card="summary"]')).toBeVisible();
  await expect(page.locator('.recap-stage')).toBeFocused();
});

test('on a short phone the summary buttons stay inside the story', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 600 });
  await page.goto(FULL);
  await waitForHydration(page);
  await toSummary(page, 9);
  await page.waitForTimeout(1_500);
  const stage = await page.locator('.recap-stage').boundingBox();
  const download = await card(page).getByRole('link', { name: 'Download image' }).boundingBox();
  expect(stage && download && download.y + download.height <= stage.y + stage.height).toBe(true);
});

test('on a phone the badges stop at eight plus a "+N more" chip inside the story', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 600 });
  await page.goto(FULL);
  await waitForHydration(page);
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('.recap-card[data-card="community"]')).toBeVisible();
  await page.waitForTimeout(1_500);
  await expect(card(page).locator('.recap-badges figure')).toHaveCount(8);
  const more = card(page).locator('.recap-badges__more');
  await expect(more).toHaveText('+3 more');
  const stage = await page.locator('.recap-stage').boundingBox();
  const last = await more.boundingBox();
  expect(stage && last && last.y + last.height <= stage.y + stage.height && last.x + last.width <= stage.x + stage.width).toBe(true);
});

test('on a phone the rationale and type lines stay inside the story', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 600 });
  await page.goto(FULL);
  await waitForHydration(page);
  const stage = await page.locator('.recap-stage').boundingBox();
  const inside = async (text: string) => {
    const box = await card(page).getByText(text).boundingBox();
    return !!(stage && box && box.y + box.height <= stage.y + stage.height && box.x + box.width <= stage.x + stage.width);
  };
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('.recap-card[data-card="rationale"]')).toBeVisible();
  await page.waitForTimeout(1_500);
  expect(await inside('of DReps with 10 or more votes in 2026.')).toBe(true);
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('.recap-card[data-card="type"]')).toBeVisible();
  await page.waitForTimeout(1_500);
  expect(await inside('Added a rationale more often than')).toBe(true);
});

test('with reduced motion the story does not advance on its own', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(FULL);
  await expect(page.locator('.recap-card[data-card="intro"]')).toBeVisible();
  const bar = page.locator('.recap-bars b').first();
  const before = await bar.evaluate((el) => el.getBoundingClientRect().width);
  await page.waitForTimeout(7_000);
  expect(await bar.evaluate((el) => el.getBoundingClientRect().width)).toBe(before);
  await expect(page.locator('.recap-card[data-card="intro"]')).toBeVisible();
});

test('without a wallet the summary offers to copy the DRep ID', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(FULL);
  await waitForHydration(page);
  await toSummary(page, 9);
  // The wallet scan gives up after about 6 s.
  const copyId = card(page).getByRole('button', { name: 'Copy DRep ID' });
  await expect(copyId).toBeVisible({ timeout: 10_000 });
  await expect(card(page).getByText("Open this page in your wallet's browser to delegate.")).toBeVisible();
  await copyId.click();
  await expect(page.getByRole('status').filter({ hasText: 'DRep ID copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('drep1yt3wqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqg8jz4t6');
  // The left column sits over the back tap zone, the button must still take the click.
  await card(page).getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Link copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/recap\/2026\/e2e-test-drep\/$/);
  await expect(page.locator('.recap-card[data-card="summary"]')).toBeVisible();
});

test('an inactive DRep shows the inactive note instead of the delegate button', async ({ page }) => {
  await page.goto(INACTIVE);
  await waitForHydration(page);
  await toSummary(page, 3);
  await expect(card(page).getByText('This DRep is currently inactive, so a delegation would have no effect.')).toBeVisible();
  await expect(card(page).getByRole('button', { name: /Delegate/ })).toHaveCount(0);
});

test('an unknown DRep redirects to the DRep directory', async ({ page }) => {
  const res = await page.goto('/recap/2026/no-such-drep-e2e/');
  expect(new URL(page.url()).pathname).toBe('/dreps/');
  expect(res?.ok()).toBe(true);
});

walletTest('with a wallet the delegate dialog opens over the whole page', async ({ page }) => {
  await page.goto(FULL);
  await waitForHydration(page);
  await toSummary(page, 9);
  await card(page).getByRole('button', { name: 'Delegate voting power to this DRep' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delegate voting power' });
  await expect(dialog).toBeVisible();
  // A transformed card would trap the fixed backdrop inside the story.
  const backdrop = await page.locator('.drep-dialog__backdrop').boundingBox();
  // The page always reserves a scrollbar gutter, which a classic scrollbar
  // (Linux CI) fills, so the backdrop may stop up to that gutter.
  const viewport = page.viewportSize();
  expect(backdrop?.x).toBe(0);
  expect(backdrop?.y).toBe(0);
  expect(backdrop?.width).toBeGreaterThanOrEqual((viewport?.width ?? 0) - 20);
  expect(backdrop?.height).toBe(viewport?.height);
  // Nothing of the page, the site header included, sits above the backdrop.
  expect(await page.evaluate(() => !!document.elementFromPoint(5, 5)?.closest('.drep-dialog__backdrop'))).toBe(true);
  // The card's white ink does not reach the dialog.
  expect(await dialog.evaluate((el) => getComputedStyle(el).color)).not.toBe('rgb(255, 255, 255)');
  // The open dialog keeps the keyboard, the story stays on the summary.
  await page.keyboard.press('ArrowLeft');
  await expect(dialog).toBeVisible();
});

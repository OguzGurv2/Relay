import { expect, test } from '@playwright/test';

test('walkthrough exhausts a delivery, replays the same event, and restores the saved queue', async ({ page }) => {
  await page.goto('/');
  const start = page.getByRole('button', { name: 'Start walkthrough', exact: true });
  const progress = page.getByRole('progressbar', { name: 'Walkthrough progress' });
  const enqueue = page.getByRole('button', { name: 'Enqueue event' });
  const step = page.getByRole('button', { name: 'Step queue' });
  const saved = () => page.evaluate(() => localStorage.getItem('relay:console:v1'));
  await expect.poll(saved).not.toBeNull();
  const initial = await saved();

  await start.click();
  await expect(progress).toHaveAttribute('value', '0');
  await page.getByRole('button', { name: 'Go to control' }).click();
  await expect(enqueue).toBeFocused();
  await page.keyboard.press('Enter');
  await step.click();
  await page.getByLabel('Scenario').selectOption('persistent');
  await enqueue.click();

  const history = page.locator('.inspector');
  const failedID = (await history.locator('.identifier').innerText()).split(' / ')[0];
  expect(failedID).toMatch(/^evt-\d+$/);
  for (let i = 0; i < 3; i += 1) await step.click();
  await expect(history.getByText('Dead-lettered', { exact: true })).toHaveCount(2);
  await history.getByRole('button', { name: 'Replay event' }).click();
  await step.click();

  await expect(progress).toHaveAttribute('value', '5');
  await expect(page.getByText(failedID + ' · Ready after replay')).toBeVisible();
  await expect(history.getByText('Dead-lettered', { exact: true })).toBeVisible();
  await expect(history.getByText('Retry scheduled', { exact: true })).toHaveCount(2);
  expect(await saved()).toBe(initial);

  await page.getByRole('button', { name: 'Continue exploring' }).click();
  await expect(start).toBeFocused();
  await expect(page.getByRole('button', { name: /Dead letters 1/ })).toBeVisible();
  expect(await saved()).toBe(initial);
});

test('mobile reduced-motion layout handles a rejected event and keeps its history after reload', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Media pipeline' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // The seeded queue contains an available notification and a scheduled retry.
  await page.getByLabel('Scenario').selectOption('malformed');
  await page.getByRole('button', { name: 'Enqueue event' }).click();
  const invalid = await page.locator('.inspector .selected-name').innerText();
  expect(invalid).toMatch(/^evt-\d+$/);
  const step = page.getByRole('button', { name: 'Step queue' });

  // The notification was enqueued before the retry was due.
  await step.click();
  await step.click();
  const history = page.locator('.inspector');
  await expect(history.getByText('Rejected', { exact: true })).toBeVisible();
  await expect(history.getByText('Missing object key. Terminal validation error, no retry.')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: /Event log/ }).click();
  await page.getByRole('row', { name: new RegExp(invalid + ' Rejected') }).getByRole('button').click();
  await expect(history.getByText('Rejected', { exact: true })).toBeVisible();
});

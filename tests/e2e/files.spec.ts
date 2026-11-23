import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { accessKey, apiPrefix, readZipEntries, zipFixture } from '../fixtures.js';

const apiHeaders = { 'X-API-Key': accessKey };

test('shows the empty state and refreshes application routes', async ({ page, request }): Promise<void> => {
  await page.goto('/files');
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('No files yet', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  const missingApi = await request.get('/api/v1/unknown', { headers: apiHeaders });
  expect(missingApi.status()).toBe(404);
  expect(missingApi.headers()['content-type']).toContain('application/json');
});

test('browser and API share files, metadata, authentication and exact bytes', async ({ page, request }): Promise<void> => {
  const original = zipFixture();
  const uploaded = await request.post(`${apiPrefix}/files/upload`, {
    headers: apiHeaders,
    multipart: { file: { name: 'เอกสารจาก-api.zip', mimeType: 'application/zip', buffer: original } },
  });
  expect(uploaded.status()).toBe(201);
  const apiFile = (await uploaded.json()).file;
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('table').getByText('เอกสารจาก-api.zip', { exact: true })).toBeVisible();
  expect(await page.evaluate((): string[] => Object.keys(localStorage))).toHaveLength(0);
  const cookie = (await page.context().cookies()).find((entry): boolean => entry.httpOnly);
  expect(cookie?.sameSite).toBe('Strict');
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download เอกสารจาก-api.zip', exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe('เอกสารจาก-api.zip');
  const path = await download.path();
  expect(await readFile(path)).toEqual(original);
  const browserBytes = zipFixture('web.txt', Buffer.from('Uploaded by a browser'));
  await page.locator('input[type=file]').setInputFiles({ name: 'browser-upload.zip', mimeType: 'application/zip', buffer: browserBytes });
  await expect(page.getByRole('table').getByText('browser-upload.zip', { exact: true })).toBeVisible();
  const listing = await request.get(`${apiPrefix}/files?search=browser-upload`, { headers: apiHeaders });
  const webFile = (await listing.json()).files[0];
  expect(webFile.checksum).toBe(createHash('sha256').update(browserBytes).digest('hex'));
  const throughApi = await request.get(webFile.downloadUrl, { headers: apiHeaders });
  expect(await throughApi.body()).toEqual(browserBytes);
  const throughSession = await page.request.get(`${apiPrefix}/files/${apiFile.id}`);
  expect((await throughSession.json()).file).toEqual(apiFile);
  await page.getByRole('button', { name: 'Delete browser-upload.zip', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete file', exact: true }).click();
  await expect(page.getByRole('table').getByText('browser-upload.zip', { exact: true })).toHaveCount(0);
  expect((await request.get(webFile.downloadUrl, { headers: apiHeaders })).status()).toBe(404);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect((await page.request.get(apiFile.downloadUrl)).status()).toBe(401);
});

test('login errors, search, server pagination, empty results and upload failure feedback', async ({ page, request }): Promise<void> => {
  for (let index = 0; index < 12; index += 1) {
    await request.post(`${apiPrefix}/files/upload`, {
      headers: apiHeaders,
      multipart: { file: { name: `paging-${String(index).padStart(2, '0')}.txt`, mimeType: 'text/plain', buffer: Buffer.from('paging') } },
    });
  }
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill('incorrect-key');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('table').locator('tbody tr[data-row-key]')).toHaveCount(10);
  await page.getByRole('button', { name: 'Page 2', exact: true }).click();
  await expect(page.getByRole('table').locator('tbody tr[data-row-key]').first()).toBeVisible();
  await page.getByRole('textbox', { name: 'Search files', exact: true }).fill('no-such-file');
  await page.getByRole('textbox', { name: 'Search files', exact: true }).press('Enter');
  await expect(page.getByText('No matching files', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Search files', exact: true }).fill('paging-04');
  await page.getByRole('textbox', { name: 'Search files', exact: true }).press('Enter');
  await expect(page.getByRole('table').locator('tbody tr[data-row-key]')).toHaveCount(1);
  await page.locator('input[type=file]').setInputFiles({ name: 'invalid.zip', mimeType: 'application/zip', buffer: Buffer.from('plain text') });
  await expect(page.getByRole('alert').getByText('Upload failed', { exact: true })).toBeVisible();
});

test('browser upload validates size and displays progress', async ({ page }): Promise<void> => {
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({ name: 'too-large.zip', mimeType: 'application/zip', buffer: Buffer.alloc(30 * 1024 * 1024 + 1) });
  await expect(page.getByRole('alert').getByText('This file exceeds the upload size limit.', { exact: true })).toBeVisible();
  await page.route('**/api/v1/files/upload', async (route): Promise<void> => {
    await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 600));
    await route.continue();
  });
  await page.locator('input[type=file]').setInputFiles({ name: 'progress.zip', mimeType: 'application/zip', buffer: zipFixture() });
  await expect(page.getByRole('progressbar', { name: 'Upload progress progress.zip' })).toHaveAttribute('aria-valuenow', /^(?:[0-9]{1,2}|100)$/);
  await expect(page.getByRole('table').getByText('progress.zip', { exact: true })).toBeVisible();
});

test('keeps all file actions visible at mobile width', async ({ page, request }): Promise<void> => {
  const filename = 'เอกสารมือถือ.zip';
  const uploaded = await request.post(`${apiPrefix}/files/upload`, {
    headers: apiHeaders,
    multipart: { file: { name: filename, mimeType: 'application/zip', buffer: zipFixture() } },
  });
  expect(uploaded.status()).toBe(201);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: filename });
  await expect(row).toBeVisible();
  const actions = [
    row.getByRole('link', { name: `Download ${filename}`, exact: true }),
    ...['Copy download URL', 'Copy File ID', 'Delete'].map((label) =>
      row.getByRole('button', { name: `${label} ${filename}`, exact: true })),
  ];
  await row.scrollIntoViewIfNeeded();
  for (const action of actions) await expect(action).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate((): number => document.documentElement.scrollWidth)).toBe(390);
  await page.evaluate((): void => { window.scrollBy(0, 200); });
  expect(await page.evaluate((): number => window.scrollY)).toBeGreaterThan(0);
  const header = await page.getByRole('banner').boundingBox();
  expect(header?.y).toBeCloseTo(0, 0);
  await expect(page.getByRole('button', { name: 'Open on phone', exact: true })).toBeInViewport({ ratio: 1 });
});

test('uploads a mixed file queue sequentially and retries only the rejected file', async ({ page, request }): Promise<void> => {
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  const started: string[] = [];
  let active = 0;
  let maximumActive = 0;
  let rejected = false;
  await page.route('**/api/v1/files/upload', async (route): Promise<void> => {
    const body = route.request().postDataBuffer()?.toString('latin1') ?? '';
    const name = /filename="([^"]+)"/u.exec(body)?.[1] ?? '';
    started.push(name);
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    try {
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, name === 'queue-first.zip' ? 800 : 200));
      if (name === 'queue-retry.zip' && !rejected) {
        rejected = true;
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'TEMPORARY_FAILURE', message: 'Test server temporarily unavailable' } }) });
        return;
      }
      const response = await route.fetch();
      await route.fulfill({ response });
    } finally {
      active -= 1;
    }
  });
  const input = page.getByLabel('Choose file to upload', { exact: true });
  await expect(input).toHaveAttribute('multiple', '');
  await input.setInputFiles([
    { name: 'queue-first.zip', mimeType: 'application/zip', buffer: zipFixture() },
    { name: 'queue-invalid.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('unsupported') },
    { name: 'queue-retry.zip', mimeType: 'application/zip', buffer: zipFixture() },
    { name: 'queue-last.zip', mimeType: 'application/zip', buffer: zipFixture() },
  ]);
  const first = page.getByRole('listitem', { name: 'Upload queue-first.zip', exact: true });
  const invalid = page.getByRole('listitem', { name: 'Upload queue-invalid.exe', exact: true });
  const retry = page.getByRole('listitem', { name: 'Upload queue-retry.zip', exact: true });
  const last = page.getByRole('listitem', { name: 'Upload queue-last.zip', exact: true });
  await expect(first.getByText('Uploading', { exact: true })).toBeVisible();
  const dropped = await page.evaluateHandle((bytes: number[]): DataTransfer => {
    const transfer = new DataTransfer();
    for (const name of ['queue-drop-a.zip', 'queue-drop-b.zip']) {
      transfer.items.add(new File([new Uint8Array(bytes)], name, { type: 'application/zip' }));
    }
    return transfer;
  }, Array.from(zipFixture()));
  await page.getByRole('region', { name: 'Upload files', exact: true }).locator('label').dispatchEvent('drop', { dataTransfer: dropped });
  await dropped.dispose();
  await expect(first.getByText('Upload complete', { exact: true })).toBeVisible();
  await expect(invalid.getByText('Invalid file', { exact: true })).toBeVisible();
  await expect(retry.getByText('Upload failed', { exact: true }).first()).toBeVisible();
  await expect(last.getByText('Upload complete', { exact: true })).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'Upload queue-drop-b.zip', exact: true }).getByText('Upload complete', { exact: true })).toBeVisible();
  expect(started).toEqual(['queue-first.zip', 'queue-retry.zip', 'queue-last.zip', 'queue-drop-a.zip', 'queue-drop-b.zip']);
  expect(maximumActive).toBe(1);
  await expect(first.getByRole('button', { name: 'Retry upload queue-first.zip', exact: true })).toHaveCount(0);
  await expect(invalid.getByRole('button', { name: 'Retry upload queue-invalid.exe', exact: true })).toHaveCount(0);
  await retry.getByRole('button', { name: 'Retry upload queue-retry.zip', exact: true }).click();
  await expect(retry.getByText('Upload complete', { exact: true })).toBeVisible();
  expect(started).toEqual(['queue-first.zip', 'queue-retry.zip', 'queue-last.zip', 'queue-drop-a.zip', 'queue-drop-b.zip', 'queue-retry.zip']);
  expect(maximumActive).toBe(1);
  const listing = await request.get(`${apiPrefix}/files?search=queue-`, { headers: apiHeaders });
  expect(listing.status()).toBe(200);
  const files: Array<{ originalName: string }> = (await listing.json()).files;
  expect(files.map((file): string => file.originalName).sort()).toEqual(['queue-drop-a.zip', 'queue-drop-b.zip', 'queue-first.zip', 'queue-last.zip', 'queue-retry.zip']);
});

test('renders a local QR code for a selectable LAN web address', async ({ page }): Promise<void> => {
  const lanUrls = ['https://192.168.50.10:3001/', 'http://192.168.50.20:3001/'];
  const outgoing: string[] = [];
  page.on('request', (request): void => { outgoing.push(request.url()); });
  await page.route('**/api/v1/server/lan-urls', async (route): Promise<void> => {
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ lanUrls }) });
  });
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Open on phone', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Open on phone', exact: true });
  await expect(dialog).toBeVisible();
  const canvas = dialog.getByRole('img', { name: 'QR code for the LAN web address', exact: true });
  await expect(canvas).toBeVisible();
  const darkPixels = await canvas.evaluate((element): number => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('QR code must render in a canvas');
    const context = element.getContext('2d');
    if (!context) throw new Error('Canvas context unavailable');
    const pixels = context.getImageData(0, 0, element.width, element.height).data;
    let count = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index] < 128 && pixels[index + 1] < 128 && pixels[index + 2] < 128 && pixels[index + 3] > 0) count += 1;
    }
    return count;
  });
  expect(darkPixels).toBeGreaterThan(100);
  await expect(dialog.getByRole('link', { name: lanUrls[0], exact: true })).toHaveAttribute('href', lanUrls[0]);
  await dialog.getByRole('combobox', { name: 'LAN address', exact: true }).selectOption(lanUrls[1]);
  await expect(dialog.getByRole('link', { name: lanUrls[1], exact: true })).toHaveAttribute('href', lanUrls[1]);
  expect(await dialog.innerHTML()).not.toContain(accessKey);
  for (const value of lanUrls) {
    expect(new URL(value).search).toBe('');
    expect(value).not.toContain(accessKey);
  }
  expect(outgoing.every((url): boolean => new URL(url).origin === 'http://127.0.0.1:3101')).toBe(true);
});

test('keeps selections across filters and downloads only selected files in one ZIP', async ({ page, request }): Promise<void> => {
  const files = [
    { name: 'bundle-first.txt', content: 'first selected exact bytes' },
    { name: 'bundle-ภาษาไทย.txt', content: 'เนื้อหาที่เลือกจากอีกตัวกรอง' },
    { name: 'bundle-excluded.txt', content: 'unselected file' },
  ];
  for (const file of files) {
    const response = await request.post(`${apiPrefix}/files/upload`, {
      headers: apiHeaders,
      multipart: { file: { name: file.name, mimeType: 'text/plain', buffer: Buffer.from(file.content) } },
    });
    expect(response.status()).toBe(201);
  }
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const search = page.getByRole('textbox', { name: 'Search files', exact: true });
  const downloadButton = page.getByRole('button', { name: 'Download ZIP', exact: true });
  await search.fill('bundle-first');
  await search.press('Enter');
  await page.getByRole('checkbox', { name: 'Select bundle-first.txt', exact: true }).check();
  await expect(downloadButton).toBeDisabled();
  await search.fill('bundle-ภาษาไทย');
  await search.press('Enter');
  await page.getByRole('checkbox', { name: 'Select bundle-ภาษาไทย.txt', exact: true }).check();
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
  await expect(downloadButton).toBeEnabled();
  const preflight = page.waitForResponse((response): boolean => response.request().method() === 'HEAD' && response.url().includes('/files/bundle?'));
  const downloadEvent = page.waitForEvent('download');
  await downloadButton.click();
  expect((await preflight).status()).toBe(200);
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe('lan-files.zip');
  const entries = await readZipEntries(await readFile(await download.path()));
  expect(entries.map((entry): string => entry.name).sort()).toEqual(['bundle-first.txt', 'bundle-ภาษาไทย.txt'].sort());
  for (const file of files.slice(0, 2)) {
    expect(entries.find((entry): boolean => entry.name === file.name)?.content).toEqual(Buffer.from(file.content));
  }
  await page.getByRole('button', { name: 'Clear selection', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Select bundle-ภาษาไทย.txt', exact: true })).not.toBeChecked();
});

test('opens document previews and keeps text content literal', async ({ page, request }): Promise<void> => {
  const literal = '<b>ข้อความทดสอบ</b>';
  const fixtures = [
    { name: 'preview-browser.txt', type: 'text/plain', bytes: Buffer.from(literal) },
    { name: 'preview-browser.png', type: 'image/png', bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64') },
    { name: 'preview-browser.pdf', type: 'application/pdf', bytes: blankPdf() },
  ];
  for (const fixture of fixtures) {
    const response = await request.post(`${apiPrefix}/files/upload`, {
      headers: apiHeaders,
      multipart: { file: { name: fixture.name, mimeType: fixture.type, buffer: fixture.bytes } },
    });
    expect(response.status()).toBe(201);
  }
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const trigger = page.getByRole('button', { name: 'Preview preview-browser.txt', exact: true });
  await trigger.click();
  const textDialog = page.getByRole('dialog', { name: 'preview-browser.txt', exact: true });
  await expect(textDialog.getByLabel('Text preview')).toHaveText(literal);
  await expect(textDialog.locator('pre b')).toHaveCount(0);
  await expect(textDialog.getByRole('link', { name: 'Download file', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.getByRole('button', { name: 'Preview preview-browser.png', exact: true }).click();
  const image = page.getByRole('dialog', { name: 'preview-browser.png', exact: true }).getByRole('img');
  await expect.poll(async (): Promise<number> => image.evaluate((element): number => element instanceof HTMLImageElement ? element.naturalWidth : 0)).toBe(1);
  await page.keyboard.press('Escape');
  const pdfResponse = page.waitForResponse((response): boolean =>
    response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/preview'));
  await page.getByRole('button', { name: 'Preview preview-browser.pdf', exact: true }).click();
  const pdf = await pdfResponse;
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toBe('application/pdf');
  const pdfDialog = page.getByRole('dialog', { name: 'preview-browser.pdf', exact: true });
  await expect(pdfDialog.getByTitle('PDF preview')).toHaveAttribute('src', /\/preview$/u);
  await expect(pdfDialog.getByRole('link', { name: 'Open PDF' })).toHaveAttribute('href', /\/preview$/u);
});

function blankPdf(): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>',
  ];
  let content = '%PDF-1.4\n';
  let references = '0000000000 65535 f \n';
  for (const [index, object] of objects.entries()) {
    references += `${String(content.length).padStart(10, '0')} 00000 n \n`;
    content += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  return Buffer.from(content + `xref\n0 4\n${references}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${content.length}\n%%EOF\n`);
}

test('cancels active and queued uploads while continuing the next file', async ({ page, request }): Promise<void> => {
  const active = 'cancel-active.txt';
  const queued = 'cancel-queued.txt';
  const remaining = 'cancel-keep.txt';
  const sent: string[] = [];
  let release: (() => void) | undefined;
  const hold = new Promise<void>((resolve): void => { release = resolve; });
  await page.route('**/api/v1/files/upload', async (route): Promise<void> => {
    const name = /filename="([^"]+)"/u.exec(route.request().postData() ?? '')?.[1] ?? '';
    sent.push(name);
    if (name === active) {
      await hold;
      await route.abort().catch(() => {});
      return;
    }
    await route.continue();
  });
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  try {
    await page.getByLabel('Choose file to upload', { exact: true }).setInputFiles([active, queued, remaining].map((name) => ({
      name, mimeType: 'text/plain', buffer: Buffer.from(name),
    })));
    await expect.poll((): string[] => [...sent]).toEqual([active]);
    for (const name of [queued, active]) {
      const row = page.getByRole('listitem', { name: `Upload ${name}`, exact: true });
      await row.getByRole('button', { name: `Cancel upload ${name}`, exact: true }).click();
      await expect(row.getByText('Cancelled', { exact: true })).toBeVisible();
      await expect(row.getByRole('button', { name: `Retry upload ${name}`, exact: true })).toHaveCount(0);
    }
    await expect(page.getByRole('listitem', { name: `Upload ${remaining}`, exact: true }).getByText('Upload complete')).toBeVisible();
    expect(sent).toEqual([active, remaining]);
    const response = await request.get(`${apiPrefix}/files?search=cancel-`, { headers: apiHeaders });
    expect((await response.json()).files.map((file: { originalName: string }): string => file.originalName)).toEqual([remaining]);
    await page.reload();
    await page.getByRole('button', { name: 'Transfer history', exact: true }).click();
    const history = page.getByRole('dialog', { name: 'Transfer history', exact: true });
    for (const name of [queued, active]) {
      await expect(history.getByRole('listitem').filter({ hasText: name })).toContainText('Cancelled');
    }
    await expect(history.getByRole('listitem').filter({ hasText: remaining })).toContainText('Uploaded');
  } finally {
    release?.();
  }
});

test('keeps browser transfer records after reload and clears only history', async ({ page, request }): Promise<void> => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const trigger = page.getByRole('button', { name: 'Transfer history', exact: true });
  await expect(trigger).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeInViewport({ ratio: 1 });
  await trigger.click();
  const history = page.getByRole('dialog', { name: 'Transfer history', exact: true });
  await expect(history.getByText('No transfers yet.')).toBeVisible();
  await history.getByRole('button', { name: 'Close history' }).click();
  const valid = 'history-test.txt';
  const invalid = 'history-invalid.exe';
  await page.getByLabel('Choose file to upload', { exact: true }).setInputFiles([valid, invalid].map((name) => ({
    name, mimeType: 'text/plain', buffer: Buffer.from(name),
  })));
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: `Download ${valid}`, exact: true }).click();
  expect((await download).suggestedFilename()).toBe(valid);
  await page.reload();
  await trigger.click();
  const rows = history.getByRole('listitem');
  await expect(rows.filter({ hasText: valid }).filter({ hasText: 'Uploaded' })).toHaveCount(1);
  await expect(rows.filter({ hasText: valid }).filter({ hasText: 'Download requested' })).toHaveCount(1);
  await expect(rows.filter({ hasText: invalid })).toContainText('Failed');
  const snapshot = await page.evaluate(() => window.localStorage.getItem('lan-file-service.transfer-history.v1'));
  expect(snapshot).not.toContain(accessKey);
  expect(snapshot).not.toContain('/api/');
  await history.getByRole('button', { name: 'Clear history', exact: true }).click();
  await history.getByRole('button', { name: 'Confirm clear', exact: true }).click();
  await expect(history.getByText('No transfers yet.')).toBeVisible();
  const listing = await request.get(`${apiPrefix}/files?search=${valid}`, { headers: apiHeaders });
  expect((await listing.json()).pagination.total).toBe(1);
});

test('shows a near-quota warning and sends the review filter', async ({ page }): Promise<void> => {
  await page.route('**/api/v1/storage/usage', async (route): Promise<void> => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), quotaBytes: 1000, usedBytes: 850, retentionDays: 30, retentionEligibleCount: 1 } });
  });
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('progressbar', { name: 'Storage quota usage' })).toHaveAttribute('aria-valuenow', '85');
  await expect(page.getByText('Storage is near its quota.')).toBeVisible();
  await expect(page.getByText('1 file to review')).toBeVisible();
  const filter = page.waitForResponse((response): boolean => new URL(response.url()).searchParams.get('retention') === 'expired');
  await page.getByRole('button', { name: 'Review old files', exact: true }).click();
  expect((await filter).status()).toBe(200);
  await expect(page.getByRole('button', { name: 'Show all files', exact: true })).toBeVisible();
});

test('resumes at the server-confirmed offset after a successful chunk response is lost', async ({ page, request }): Promise<void> => {
  const filename = 'resumable-network.txt';
  const bytes = Buffer.concat([Buffer.alloc(1024 * 1024, 65), Buffer.from('resumed exact bytes ภาษาไทย')]);
  let lostResponse = false;
  let healthy = false;
  let failedHealthChecks = 0;
  let lostCompletion = false;
  const patchOffsets: number[] = [];
  const observedOffsets: number[] = [];
  await page.route('**/health', async (route): Promise<void> => {
    if (!healthy) {
      failedHealthChecks += 1;
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{"status":"unavailable"}' });
      return;
    }
    await route.continue();
  });
  await page.route('**/api/v1/uploads/resumable/**', async (route): Promise<void> => {
    const method = route.request().method();
    if (method === 'PATCH') {
      patchOffsets.push(Number(route.request().headers()['upload-offset']));
      if (!lostResponse) {
        const accepted = await route.fetch();
        expect(accepted.status()).toBe(200);
        expect((await accepted.json()).offset).toBe(1024 * 1024);
        lostResponse = true;
        await route.abort('connectionreset');
        return;
      }
    }
    if (method === 'POST' && route.request().url().endsWith('/complete') && !lostCompletion) {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      expect((await response.json()).complete).toBe(true);
      lostCompletion = true;
      await route.abort('connectionreset');
      return;
    }
    if (method === 'GET') {
      const response = await route.fetch();
      const state = await response.json();
      observedOffsets.push(state.offset);
      await route.fulfill({ response });
      return;
    }
    await route.continue();
  });
  await page.goto('/');
  await page.getByLabel('Access key', { exact: true }).fill(accessKey);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Choose file to upload', { exact: true }).setInputFiles({ name: filename, mimeType: 'text/plain', buffer: bytes });
  const item = page.getByRole('listitem', { name: `Upload ${filename}`, exact: true });
  await expect(item.getByText('Waiting for server', { exact: true })).toBeVisible();
  await expect.poll((): number => failedHealthChecks).toBeGreaterThan(0);
  healthy = true;
  await expect(item.getByText('Upload complete', { exact: true })).toBeVisible({ timeout: 15000 });
  expect(lostCompletion).toBe(true);
  expect(patchOffsets).toEqual([0, 1024 * 1024]);
  expect(observedOffsets).toContain(1024 * 1024);
  const listing = await request.get(`${apiPrefix}/files?search=${filename}`, { headers: apiHeaders });
  const files = (await listing.json()).files;
  expect(files).toHaveLength(1);
  expect(files[0].checksum).toBe(createHash('sha256').update(bytes).digest('hex'));
  const download = await request.get(files[0].downloadUrl, { headers: apiHeaders });
  expect(await download.body()).toEqual(bytes);
});

test('receives files from guests, reports completion and revokes public links', async ({ browser, page }): Promise<void> => {
  const filename = 'inbox-from-guest.txt';
  const bytes = Buffer.from('hello from a guest');
  const guestContext = await browser.newContext();
  try {
    await page.goto('/');
    await page.getByLabel('Access key', { exact: true }).fill(accessKey);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Inboxes & links' }).click();
    await page.getByRole('textbox', { name: 'Link name' }).fill('Guest receipts');
    await page.getByRole('button', { name: 'Create inbox', exact: true }).click();
    const inboxRow = page.getByRole('listitem').filter({ hasText: 'Guest receipts' });
    await expect(inboxRow.getByRole('button', { name: 'Copy link' })).toBeEnabled();
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('combobox', { name: 'Address used when copying links' }).selectOption(new URL(page.url()).origin);
    await inboxRow.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByText('Link copied.', { exact: true })).toBeVisible();
    const inboxUrl = await page.evaluate(() => navigator.clipboard.readText());
    expect(new URL(inboxUrl).pathname).toBe('/receive');
    const guest = await guestContext.newPage();
    await guest.goto(inboxUrl);
    await expect(guest.getByRole('heading', { name: 'Guest receipts' })).toBeVisible();
    await guest.getByLabel('Choose files').setInputFiles({ name: filename, mimeType: 'text/plain', buffer: bytes });
    await guest.getByRole('button', { name: /^Send/ }).click();
    await expect(guest.getByText(`${filename} — received successfully`, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: /^Notifications/ }).click();
    const notifications = page.getByRole('dialog', { name: 'Notifications' });
    await expect(notifications.getByText(filename, { exact: true })).toBeVisible({ timeout: 12_000 });
    await expect(notifications.getByText('File received', { exact: true })).toBeVisible();
    await notifications.getByRole('button', { name: 'Close notifications' }).click();

    await inboxRow.getByRole('button', { name: 'Revoke' }).click();
    await expect(inboxRow.getByText(/revoked/)).toBeVisible();
    await guest.reload();
    await expect(guest.getByRole('alert')).toContainText(/expired|revoked|unavailable/i);

    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await page.getByRole('textbox', { name: 'Search files' }).fill(filename);
    await page.getByRole('button', { name: `Share file ${filename}`, exact: true }).click();
    await page.getByRole('button', { name: 'Create download link', exact: true }).click();
    const shareRow = page.getByRole('listitem').filter({ hasText: filename });
    await expect(shareRow.getByRole('button', { name: 'Copy link' })).toBeEnabled();
    const shareList = await page.request.get(`${apiPrefix}/links`);
    const share = (await shareList.json()).links.find((link: { label: string }): boolean => link.label === filename);
    const download = await guest.request.get(`${apiPrefix}/public/download/${share.token}`);
    expect(download.ok()).toBe(true);
    expect(await download.body()).toEqual(bytes);
    await shareRow.getByRole('button', { name: 'Revoke' }).click();
    await expect(shareRow.getByText(/revoked/)).toBeVisible();
    expect((await guest.request.get(`${apiPrefix}/public/download/${share.token}`)).status()).toBe(404);
  } finally {
    await guestContext.close();
  }
});

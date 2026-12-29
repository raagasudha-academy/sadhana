import { expect, test } from '@playwright/test';

test('phone homework recording can be reviewed before attaching', async ({ page }) => {
  await page.addInitScript(() => {
    class FixtureRecorder extends EventTarget {
      static isTypeSupported(type: string) {
        return type === 'audio/webm';
      }
      state = 'inactive';
      mimeType = 'audio/webm';
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.dispatchEvent(
          new BlobEvent('dataavailable', { data: new Blob(['audio'], { type: this.mimeType }) }),
        );
        this.dispatchEvent(new Event('stop'));
      }
    }
    Object.defineProperty(window, 'MediaRecorder', { value: FixtureRecorder });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    });
  });
  await page.goto('/e2e-fixtures/roles.html?scenario=mobile-parity&scope=sruti&role=student');
  await page.getByRole('button', { name: 'Toggle menu' }).click();
  const learning = page.getByRole('button', { name: 'Learning', exact: true });
  if ((await learning.getAttribute('aria-expanded')) !== 'true') await learning.click();
  await page.getByRole('button', { name: 'My learning', exact: true }).click();
  await page.getByRole('button', { name: /Slow practice exercise/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Homework details' });
  await dialog.getByRole('button', { name: 'Record an audio attachment' }).click();
  await expect(dialog.getByRole('timer')).toContainText('Recording');
  await expect(dialog.getByRole('button', { name: 'Back' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Stop recording' }).click();
  await expect(dialog.getByLabel('Preview recording')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Attach recording' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(dialog.getByRole('button', { name: 'Record an audio attachment' })).toBeVisible();
  await expect(dialog.getByLabel('Add homework attachments')).toBeAttached();
});

test('oversized photos resize in the browser without changing aspect ratio', async ({ page }) => {
  await page.goto('/e2e-fixtures/roles.html?scenario=mobile-parity&scope=sruti&role=student');
  const result = await page.evaluate(async () => {
    const path = '/src/prepareHomeworkAttachment.ts';
    const { prepareHomeworkAttachment } = await import(/* @vite-ignore */ path);
    const canvas = document.createElement('canvas');
    canvas.width = 2400;
    canvas.height = 1800;
    const ctx = canvas.getContext('2d')!;
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    for (let offset = 0; offset < pixels.data.length; offset += 65536) {
      crypto.getRandomValues(
        pixels.data.subarray(offset, Math.min(offset + 65536, pixels.data.length)),
      );
    }
    ctx.putImageData(pixels, 0, 0);
    const original = await new Promise<Blob>((resolve) =>
      canvas.toBlob((blob) => resolve(blob!), 'image/png'),
    );
    const file = await prepareHomeworkAttachment(
      new File([original], 'homework.png', { type: 'image/png' }),
    );
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    await image.decode();
    URL.revokeObjectURL(url);
    return {
      original: original.size,
      size: file.size,
      type: file.type,
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  });
  expect(result.original).toBeGreaterThan(5_000_000);
  expect(result.size).toBeLessThanOrEqual(5_000_000);
  expect(result.type).toBe('image/jpeg');
  expect(result.width / result.height).toBeCloseTo(4 / 3, 2);
});

import { afterEach, expect, test, vi } from 'vitest';
import { prepareHomeworkAttachment } from '../../../src/prepareHomeworkAttachment';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('keeps supported small files unchanged and explains invalid files', async () => {
  const photo = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' });
  expect(await prepareHomeworkAttachment(photo)).toBe(photo);
  await expect(prepareHomeworkAttachment(new File(['x'], 'bad.exe'))).rejects.toThrow('supported');
  await expect(prepareHomeworkAttachment(new File([], 'empty.jpg'))).rejects.toThrow('empty');
  await expect(
    prepareHomeworkAttachment(new File([new Uint8Array(20_000_001)], 'long.mp3')),
  ).rejects.toThrow('20 MB');
});

test('resizes oversized photos without cropping and releases the object URL', async () => {
  class TestImage {
    naturalWidth = 4000;
    naturalHeight = 3000;
    onload?: () => void;
    set src(_value: string) {
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal('Image', TestImage);
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => 'blob:photo'),
      revokeObjectURL: revoke,
    }),
  );
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
    callback(new Blob(['resized'], { type: 'image/jpeg' }));
  });
  const result = await prepareHomeworkAttachment(
    new File([new Uint8Array(5_000_001)], 'work.png', { type: 'image/png' }),
  );
  expect(result).toMatchObject({ name: 'work.jpg', type: 'image/jpeg' });
  expect(drawImage).toHaveBeenCalledWith(expect.any(TestImage), 0, 0, 2560, 1920);
  expect(revoke).toHaveBeenCalledWith('blob:photo');
});

test('explains the source size limit before decoding', async () => {
  const photo = new File(['x'], 'large.heic', { type: 'image/heic' });
  Object.defineProperty(photo, 'size', { value: 40_000_001 });
  await expect(prepareHomeworkAttachment(photo)).rejects.toThrow('40 MB');
});

import {
  homeworkFileAllowed,
  homeworkMediaMaxBytes,
  homeworkMimeForFile,
} from './homeworkMediaPolicy';

const MAX_PHOTO_SOURCE_BYTES = 40_000_000;
const MAX_PHOTO_PIXELS = 60_000_000;

export function attachmentError(file: File): string {
  const mime = homeworkMimeForFile(file);
  const limit = homeworkMediaMaxBytes(mime);
  if (!limit) return `“${file.name}” is not a supported file type. Choose a photo, audio or video.`;
  if (!file.size) return `“${file.name}” is empty. Choose another file.`;
  return `“${file.name}” exceeds the ${limit / 1_000_000} MB limit. Choose a smaller file.`;
}

/** Resize only oversized photos, retaining the entire image and its aspect ratio. */
export async function prepareHomeworkAttachment(file: File): Promise<File> {
  if (homeworkFileAllowed(file)) return file;
  const mime = homeworkMimeForFile(file);
  const limit = homeworkMediaMaxBytes(mime);
  if (!mime.startsWith('image/') || !limit || !file.size) throw Error(attachmentError(file));
  if (file.size > MAX_PHOTO_SOURCE_BYTES)
    throw Error(`“${file.name}” exceeds 40 MB. Choose a smaller photo to resize and upload.`);

  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () =>
        reject(Error(`Could not open “${file.name}”. Try exporting it as JPG or PNG.`));
      element.src = url;
    });
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height || width > 12000 || height > 12000 || width * height > MAX_PHOTO_PIXELS)
      throw Error(`“${file.name}” has very large dimensions. Export a smaller JPG and try again.`);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context)
      throw Error('Photo resizing is unavailable on this device. Choose a smaller JPG.');
    for (const maxEdge of [2560, 1920, 1440]) {
      const scale = Math.min(1, maxEdge / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      // JPEG does not support transparency.
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.88, 0.76, 0.62]) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', quality),
        );
        if (blob && blob.type === 'image/jpeg' && blob.size <= 5_000_000) {
          const name = file.name.replace(/\.[^.]+$/, '') || 'photo';
          return new File([blob], `${name}.jpg`, {
            type: 'image/jpeg',
            lastModified: file.lastModified,
          });
        }
      }
    }
    throw Error(`Could not resize “${file.name}” below 5 MB. Choose a smaller photo.`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

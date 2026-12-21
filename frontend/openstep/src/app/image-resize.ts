/**
 * Client-side image downscaling before upload.
 *
 * Phone photos are often 5-15 MB; on a slow uplink that means minutes of
 * upload. We shrink them in the browser to the size actually displayed
 * (max 1500x1200, JPEG quality 0.85), which usually gives 200-500 KB.
 *
 * Anything that cannot be decoded (HEIC on non-Apple browsers, corrupted
 * files...) or that would not get smaller is sent unchanged.
 */
export const MAX_IMAGE_WIDTH = 1500;
export const MAX_IMAGE_HEIGHT = 1200;
export const JPEG_QUALITY = 0.85;

export async function resizeImage(
  file: File,
  maxWidth = MAX_IMAGE_WIDTH,
  maxHeight = MAX_IMAGE_HEIGHT,
  quality = JPEG_QUALITY,
): Promise<File> {
  // Videos and animated GIFs are left alone
  if (!file.type.startsWith('image/') || file.type === 'image/gif') {
    return file;
  }

  let bitmap: ImageBitmap;
  try {
    // 'from-image' applies the EXIF orientation (portrait phone photos)
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return file;
  }

  const scale = Math.min(1, maxWidth / bitmap.width, maxHeight / bitmap.height);
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return file;
  }
  // White background: transparent PNG areas would otherwise turn black in JPEG
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob || blob.size >= file.size) {
    return file;
  }

  const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
  return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg', lastModified: file.lastModified });
}

import type { DocumentImage, SupportedImageMime } from './types';

export const ACCEPTED_IMAGE_TYPES = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';

const MAX_IMAGE_DIMENSION_PX = 1800;

export function generateImageId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `img_${Date.now().toString(36)}_${rand}`;
}

export function resolveImageMime(file: File): SupportedImageMime | null {
  const lowerType = (file.type || '').toLowerCase();
  if (lowerType === 'image/png') return 'image/png';
  if (lowerType === 'image/jpeg' || lowerType === 'image/jpg') return 'image/jpeg';
  if (lowerType === 'image/webp') return 'image/webp';

  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.webp')) return 'image/webp';

  return null;
}

export function isSupportedImageFile(file: File | null | undefined): boolean {
  return Boolean(file && resolveImageMime(file) !== null);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image.'));
    img.src = src;
  });
}

/**
 * Reads a PNG, JPG, JPEG, or WEBP file into a DocumentImage while preserving aspect ratio.
 * Oversized images (> 1800px) are smoothly downscaled on canvas so exports stay fast and crisp.
 */
export async function readImageFileAsDocumentImage(
  file: File,
  overrides?: Partial<Pick<DocumentImage, 'widthFraction' | 'align' | 'offsetXFraction'>>
): Promise<DocumentImage> {
  const mimeType = resolveImageMime(file);
  if (!mimeType) {
    throw new Error('Only PNG, JPG, JPEG, and WEBP images are supported.');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadHtmlImage(rawDataUrl);
  let naturalWidth = img.naturalWidth || 400;
  let naturalHeight = img.naturalHeight || 300;
  let finalDataUrl = rawDataUrl;

  if (naturalWidth > MAX_IMAGE_DIMENSION_PX || naturalHeight > MAX_IMAGE_DIMENSION_PX) {
    const scale = MAX_IMAGE_DIMENSION_PX / Math.max(naturalWidth, naturalHeight);
    const targetW = Math.max(1, Math.round(naturalWidth * scale));
    const targetH = Math.max(1, Math.round(naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const quality = mimeType === 'image/png' ? undefined : 0.9;
      finalDataUrl = canvas.toDataURL(mimeType, quality);
      naturalWidth = targetW;
      naturalHeight = targetH;
    }
  }

  return {
    id: generateImageId(),
    dataUrl: finalDataUrl,
    mimeType,
    naturalWidth,
    naturalHeight,
    widthFraction: overrides?.widthFraction ?? 0.65,
    align: overrides?.align ?? 'center',
    offsetXFraction: overrides?.offsetXFraction ?? 0,
    alt: file.name || 'Inserted image',
  };
}

/**
 * Decodes a base64 data URL into raw bytes for PDF/DOCX embedding.
 */
export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function detectBinaryImageFormat(bytes: Uint8Array): 'png' | 'jpg' | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpg';
  }
  return null;
}

/**
 * Ensures any supported image (including WEBP or mismatched MIME data URLs) can be embedded
 * cleanly in PDF and DOCX by checking magic bytes and converting via canvas to PNG when needed.
 */
export async function getExportableImageBytes(
  image: DocumentImage
): Promise<{ bytes: Uint8Array; format: 'png' | 'jpg' }> {
  let decoded: Uint8Array | null = null;
  try {
    decoded = dataUrlToUint8Array(image.dataUrl);
    const detected = detectBinaryImageFormat(decoded);
    if (detected === 'png') return { bytes: decoded, format: 'png' };
    if (detected === 'jpg') return { bytes: decoded, format: 'jpg' };
  } catch {
    // Fall through to canvas conversion
  }

  // Convert WEBP / other browser-decodable formats -> PNG so pdf-lib and docx always embed cleanly
  if (typeof document !== 'undefined') {
    try {
      const img = await loadHtmlImage(image.dataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || image.naturalWidth || 400;
      canvas.height = img.naturalHeight || image.naturalHeight || 300;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngDataUrl = canvas.toDataURL('image/png');
        return { bytes: dataUrlToUint8Array(pngDataUrl), format: 'png' };
      }
    } catch {
      // Fallback below
    }
  }

  if (decoded && decoded.length > 0) {
    return { bytes: decoded, format: image.mimeType === 'image/jpeg' ? 'jpg' : 'png' };
  }
  throw new Error('Could not decode embedded image bytes.');
}

/**
 * Extracts image files from a ClipboardEvent or DragEvent DataTransfer.
 */
export function extractImageFilesFromDataTransfer(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const files: File[] = [];
  if (dt.items && dt.items.length > 0) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f && isSupportedImageFile(f)) files.push(f);
      }
    }
  }
  if (files.length === 0 && dt.files && dt.files.length > 0) {
    for (const f of Array.from(dt.files)) {
      if (isSupportedImageFile(f)) files.push(f);
    }
  }
  return files;
}

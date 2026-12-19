/**
 * Service to handle Image compression, Screen Capture, and Clipboard operations for Notes
 */

export interface ProcessedImage {
  dataUrl: string;
  name: string;
  size: number;
}

/**
 * Format bytes to readable string (e.g. 150 KB, 1.2 MB)
 */
export const formatFileSize = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/**
 * Convert File or Blob to permanent base64 data URL using FileReader
 * Guarantees zero temporary blob: URLs are persisted in notes
 */
export const fileToDataUrl = (file: File | Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Không thể đọc dữ liệu hình ảnh dạng Base64'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Lỗi FileReader khi đọc file'));
    reader.readAsDataURL(file);
  });
};

const FOUR_K_EDGE_THRESHOLD = 3840; // Preserve original quality for all images below 4K (< 3840px)
const FULL_HD_PLUS_TARGET_EDGE = 2560; // Compress 4K+ images cleanly to FullHD+ (2560px)
const ORIGINAL_PASSTHROUGH_MAX_BYTES = 15 * 1024 * 1024; // 15 MB safe cap for IndexedDB storage

/**
 * Estimate decoded byte size from a base64 data URL accurately regardless of MIME header length.
 */
const estimateDataUrlBytes = (dataUrl: string, fallbackBytes: number): number => {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return fallbackBytes;
  const base64Len = dataUrl.length - (commaIdx + 1);
  const estimated = Math.round(base64Len * 0.75);
  return estimated > 0 ? estimated : fallbackBytes;
};

/**
 * Encode a canvas at FullHD+ sharpness: prefers high-quality WebP (crisp UI text without JPEG 4:2:0 chroma blur)
 * and falls back cleanly to near-lossless JPEG if WebP encoding is unsupported.
 */
const encodeCanvasHD = (
  canvas: HTMLCanvasElement,
  quality = 0.96
): { dataUrl: string; ext: 'webp' | 'jpg' } => {
  try {
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp.startsWith('data:image/webp')) {
      return { dataUrl: webp, ext: 'webp' };
    }
  } catch {
    // Fall through to JPEG
  }
  return {
    dataUrl: canvas.toDataURL('image/jpeg', Math.min(0.97, quality + 0.01)),
    ext: 'jpg',
  };
};

/**
 * Process an image file or blob for Note attachment while preserving original quality:
 * - Images below 4K (< 3840px on both edges) and <= 15 MB keep their EXACT original bytes untouched (zero re-compression blur).
 * - Only 4K+ images (>= 3840px) or files exceeding 15 MB are downscaled cleanly to FullHD+ (2560px) at high quality.
 * - Always resolves to a permanent data:image/...;base64 string (strictly NO blob: URLs).
 */
export const compressImageFile = async (
  file: File | Blob,
  maxWidth = FULL_HD_PLUS_TARGET_EDGE,
  maxHeight = FULL_HD_PLUS_TARGET_EDGE,
  quality = 0.96
): Promise<{ dataUrl: string; size: number }> => {
  const isCustomSmallTarget =
    maxWidth < FULL_HD_PLUS_TARGET_EDGE || maxHeight < FULL_HD_PLUS_TARGET_EDGE;

  // 1. Off-thread decoding via native createImageBitmap (background thread, zero UI lag)
  if (typeof window !== 'undefined' && 'createImageBitmap' in window) {
    try {
      const bitmap = await createImageBitmap(file);
      let { width, height } = bitmap;
      const isBelow4K = width < FOUR_K_EDGE_THRESHOLD && height < FOUR_K_EDGE_THRESHOLD;

      // Fast-path: preserve original file bytes 100% untouched for all images below 4K (PNG, JPEG, WebP, etc.)
      if (
        !isCustomSmallTarget &&
        isBelow4K &&
        file.size > 0 &&
        file.size <= ORIGINAL_PASSTHROUGH_MAX_BYTES
      ) {
        bitmap.close();
        const originalDataUrl = await fileToDataUrl(file);
        return {
          dataUrl: originalDataUrl,
          size: file.size,
        };
      }

      // Downscale 4K+ (or oversized) images cleanly to FullHD+ maintaining exact aspect ratio
      if (width > maxWidth || height > maxHeight) {
        const scale = Math.min(maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, width, height);
        bitmap.close(); // Immediate memory release

        const { dataUrl } = encodeCanvasHD(canvas, quality);
        return {
          dataUrl,
          size: estimateDataUrlBytes(dataUrl, file.size),
        };
      }
      bitmap.close();
    } catch (err) {
      console.warn('createImageBitmap failed, falling back to FileReader / Canvas:', err);
    }
  }

  // 2. Safe Fallback using Image loading and FileReader fallback (strictly NO blob: URLs returned)
  return new Promise(async (resolve, reject) => {
    let base64Fallback = '';
    try {
      base64Fallback = await fileToDataUrl(file);
    } catch (_) {}

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let { width, height } = img;
      const isBelow4K = width < FOUR_K_EDGE_THRESHOLD && height < FOUR_K_EDGE_THRESHOLD;

      // Fast-path: preserve original file bytes 100% untouched for all images below 4K
      if (
        !isCustomSmallTarget &&
        isBelow4K &&
        base64Fallback &&
        file.size > 0 &&
        file.size <= ORIGINAL_PASSTHROUGH_MAX_BYTES
      ) {
        resolve({ dataUrl: base64Fallback, size: file.size });
        return;
      }

      if (width > maxWidth || height > maxHeight) {
        const scale = Math.min(maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        if (base64Fallback) {
          resolve({ dataUrl: base64Fallback, size: file.size });
        } else {
          fileToDataUrl(file).then((dUrl) => resolve({ dataUrl: dUrl, size: file.size })).catch(reject);
        }
        return;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);

      const { dataUrl } = encodeCanvasHD(canvas, quality);
      resolve({
        dataUrl,
        size: estimateDataUrlBytes(dataUrl, file.size),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      if (base64Fallback) {
        resolve({ dataUrl: base64Fallback, size: file.size });
      } else {
        fileToDataUrl(file).then((dUrl) => resolve({ dataUrl: dUrl, size: file.size })).catch(reject);
      }
    };
    img.src = objectUrl;
  });
};

/**
 * Capture current screen / window / tab using standard Web Screen Capture API
 */
export const captureScreenViaMedia = async (): Promise<ProcessedImage | null> => {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    throw new Error('Trình duyệt của bạn chưa hỗ trợ tính năng chụp màn hình trực tiếp.');
  }

  let stream: MediaStream | null = null;
  try {
    // Prompt browser screen / window picker
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        displaySurface: 'monitor',
      },
      audio: false,
    });

    const track = stream.getVideoTracks()[0];
    if (!track) {
      throw new Error('Không nhận được luồng hình ảnh từ màn hình.');
    }

    // Render frame to offscreen video element
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();

    // Small delay to ensure the video frame renders
    await new Promise((resolve) => setTimeout(resolve, 350));

    const width = video.videoWidth || 1920;
    const height = video.videoHeight || 1080;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Không thể khởi tạo canvas đồ họa');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, 0, 0, width, height);

    // Stop all media tracks immediately so the recording/sharing indicator in browser closes
    track.stop();
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    stream = null;

    // Convert to FullHD+ WebP (crisp UI text without JPEG 4:2:0 blur; falls back to JPEG 96%)
    const { dataUrl, ext } = encodeCanvasHD(canvas, 0.95);
    const estimatedSize = estimateDataUrlBytes(dataUrl, width * height);

    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}-${String(now.getSeconds()).padStart(2, '0')}`;
    const name = `Screenshot_${timeStr}.${ext}`;

    return {
      dataUrl,
      name,
      size: estimatedSize,
    };
  } catch (err: any) {
    // If stream is open on error, ensure it stops
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }

    // User cancelled native prompt
    if (err.name === 'NotAllowedError' || err.message?.includes('Permission denied')) {
      return null;
    }
    throw err;
  }
};

/**
 * Capture raw screen frame as high-res dataUrl for Snipping Tool interactive cropping
 */
export const captureScreenSnapshot = async (): Promise<string | null> => {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    throw new Error('Trình duyệt của bạn chưa hỗ trợ tính năng chụp màn hình trực tiếp.');
  }

  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        displaySurface: 'monitor',
      },
      audio: false,
    });

    const track = stream.getVideoTracks()[0];
    if (!track) {
      throw new Error('Không nhận được luồng hình ảnh từ màn hình.');
    }

    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();

    await new Promise((resolve) => setTimeout(resolve, 350));

    const width = video.videoWidth || 1920;
    const height = video.videoHeight || 1080;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Không thể khởi tạo canvas đồ họa');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, 0, 0, width, height);

    track.stop();
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    stream = null;

    return encodeCanvasHD(canvas, 0.95).dataUrl;
  } catch (err: any) {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (err.name === 'NotAllowedError' || err.message?.includes('Permission denied')) {
      return null;
    }
    throw err;
  }
};

/**
 * Trigger download of image to local disk
 */
export const downloadImage = (dataUrl: string, filename = 'note-image.jpg'): void => {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

/**
 * Copy image directly to system clipboard
 */
export const copyImageToClipboard = async (dataUrl: string): Promise<boolean> => {
  try {
    if (!navigator.clipboard || !window.ClipboardItem) return false;

    // Convert dataUrl to blob
    const res = await fetch(dataUrl);
    const blob = await res.blob();

    // ClipboardItem usually requires image/png
    let targetBlob = blob;
    if (blob.type !== 'image/png') {
      const img = new Image();
      targetBlob = await new Promise<Blob>((resolve, reject) => {
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return reject();
          ctx.drawImage(img, 0, 0);
          canvas.toBlob((b) => (b ? resolve(b) : reject()), 'image/png');
        };
        img.onerror = reject;
        img.src = dataUrl;
      });
    }

    await navigator.clipboard.write([
      new ClipboardItem({
        'image/png': targetBlob,
      }),
    ]);
    return true;
  } catch (err) {
    console.warn('Could not copy image to clipboard:', err);
    return false;
  }
};

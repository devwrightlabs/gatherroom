export interface CompressedPhoto {
  fullDataUrl: string;
  thumbDataUrl: string;
  width: number;
  height: number;
}

export async function compressPhotoFile(file: File, maxEdge = 2560, quality = 0.84): Promise<CompressedPhoto> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(bitmap, 0, 0, width, height);
  const fullDataUrl = canvas.toDataURL('image/jpeg', quality);

  const tScale = Math.min(1, 400 / Math.max(bitmap.width, bitmap.height));
  const tw = Math.max(1, Math.round(bitmap.width * tScale));
  const th = Math.max(1, Math.round(bitmap.height * tScale));
  const tCanvas = document.createElement('canvas');
  tCanvas.width = tw;
  tCanvas.height = th;
  const tCtx = tCanvas.getContext('2d');
  if (!tCtx) throw new Error('Thumb canvas unavailable');
  tCtx.drawImage(bitmap, 0, 0, tw, th);
  const thumbDataUrl = tCanvas.toDataURL('image/jpeg', 0.78);
  bitmap.close?.();

  return { fullDataUrl, thumbDataUrl, width, height };
}

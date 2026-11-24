export interface VideoCoverCrop {
  top: number;
  bottom: number;
}

// Some QQ 3:4 videos put the square artwork between two baked-in color bands.
export function readVideoCoverCrop(video: HTMLVideoElement): VideoCoverCrop | null {
  const width = 72;
  const height = 96;
  if (Math.abs(video.videoWidth / video.videoHeight - width / height) > 0.02) return null;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(video, 0, 0, width, height);
  let pixels: Uint8ClampedArray;
  try {
    pixels = context.getImageData(0, 0, width, height).data;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError') return null;
    throw error;
  }

  const bandDepth = (edge: number, direction: number) => {
    const reference = (edge * width + width / 2) * 4;
    // Compare with the edge color, sampling away from compression artifacts at the corners.
    for (let depth = 0; depth <= 17; depth++) {
      const row = (edge + direction * depth) * width * 4;
      let different = 0;
      for (let x = 8; x < width - 8; x += 2) {
        const pixel = row + x * 4;
        const distance =
          Math.abs(pixels[pixel] - pixels[reference]) +
          Math.abs(pixels[pixel + 1] - pixels[reference + 1]) +
          Math.abs(pixels[pixel + 2] - pixels[reference + 2]);
        if (distance > 30) different++;
      }
      if (different >= 4) return depth;
    }
    return 0;
  };

  const top = bandDepth(0, 1);
  const bottom = bandDepth(height - 1, -1);
  if (top < 9 || bottom < 9 || Math.abs(top - bottom) > 3) return null;
  // Step one sample into the artwork so the compressed boundary sits outside the viewport.
  return { top: (top + 1) / height, bottom: (bottom + 1) / height };
}

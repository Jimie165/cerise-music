/**
 * Menus scale in on their own compositor layer, which sits on whole device pixels. Once the
 * animation ends the text is repainted at the panel's exact offset, so a fractional device-pixel
 * position (pointer coordinates, or any CSS px under 125%/150% display scaling) makes it jump.
 */
export function snapToDevicePixel(value: number) {
  const ratio = window.devicePixelRatio;
  return Math.round(value * ratio) / ratio;
}

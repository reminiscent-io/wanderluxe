/**
 * Literal hex, like mapTheme: canvas fills and shader uniforms take concrete
 * colours, not CSS variables. Every tone sits in the warm 25-40° family, so
 * the globe reads as a paper object on the page rather than a photo of Earth.
 * There is no sunset here on purpose: that accent belongs to the page's one
 * call to action (DESIGN.md, the One Citrus Peel Rule).
 */
export const ATLAS_COLORS = {
  /** Sea: a shade under the page, so the sphere separates from sand-50. */
  sea: '#F1EBE1',
  land: '#E0D5C3',
  /** Countries with a trip that has started. */
  visited: '#C9AC86',
  /** Countries with only upcoming trips. */
  planned: '#DCC7A6',
  coast: '#60432E',
  graticule: '#CFC4B4',
  /** --primary, Roasted Bronze. */
  bronze: '#60432E',
  bronzeSoft: '#8C7059',
  cream: '#FDFCF8',
  /** Multiplied into the shaded side; bronze-tinted, never grey. */
  shade: '#B79C80',
  rim: '#B8A99B',
} as const;

/** Raw sRGB triplet in 0..1, for shaders that write colours unconverted. */
export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

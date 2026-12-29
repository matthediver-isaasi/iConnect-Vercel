// Colours used when a workspace has not chosen its own. They come from the
// workspace's main colour, never from another organisation's branding.
export const NEUTRAL_BRAND_COLOR = '#64748B';

export const brandColor = (color) => color || NEUTRAL_BRAND_COLOR;

export const brandStops = (color) => [0, 100].map((position) => ({ color: brandColor(color), position }));

// The header starts white so that a logo stays readable.
export const brandHeaderStops = (color) => [
  { color: '#FFFFFF', position: 0 },
  { color: '#FFFFFF', position: 30 },
  { color: brandColor(color), position: 50 },
  { color: brandColor(color), position: 100 },
];

/** The workspace's saved gradient colours, or its main colour when it has none. */
export function brandGradient(direction, color, savedColors) {
  const colors = savedColors?.length ? savedColors : [brandColor(color)];
  return `linear-gradient(${direction}, ${(colors.length > 1 ? colors : [colors[0], colors[0]]).join(', ')})`;
}

/** Gradient buttons match the footer: saved footer colours, else the main colour. */
export const buttonAccent = (branding, direction = 'to top right') =>
  brandGradient(direction, branding?.primaryColor, branding?.footerConfig?.gradientColors);

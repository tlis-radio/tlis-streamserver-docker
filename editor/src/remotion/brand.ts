// The radio's own pictures, shipped with the editor (not in the library): an image item uses them as tlis:<name>.
import watermarkLight from './brand/watermark-biely.png';
import watermarkDark from './brand/watermark-cierny.png';

/** 1080 × 1920, transparent, "TLIS · SK" on a tab at the left edge: light tab (for dark pictures) and dark tab */
export const BRAND: Record<string, string> = {
  'tlis:watermark': watermarkLight,
  'tlis:watermark-dark': watermarkDark,
};

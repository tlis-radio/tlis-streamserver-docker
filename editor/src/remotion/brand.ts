// The radio's own pictures and clips, shipped with the editor (not in the library): items use them as tlis:<name>.
// From the reels rules (NAS /TLIS_DATA/VIDEO/_____NÁSTROJE).
import watermarkLight from './brand/watermark-biely.png';
import watermarkDark from './brand/watermark-cierny.png';
import outro from './brand/outro.mp4';

export const BRAND: Record<string, string> = {
  /** 1080 × 1920, transparent, "TLIS · SK" on a tab at the left edge: light tab (for dark pictures) and dark tab */
  'tlis:watermark': watermarkLight,
  'tlis:watermark-dark': watermarkDark,
  /** the logo animation at the end of every reel (1080 × 1920, 0.48 s, with sound) */
  'tlis:outro': outro,
};

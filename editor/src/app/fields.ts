// What a person can change on each kind of item: the right-hand panel is drawn from this list.
// `key` is a setting in `p` that src/remotion/layers.tsx reads. Where the item sits (x, y, size, rotation, opacity)
// is the same list for every kind that has a place (PLACE), and can also be set by dragging its frame in the preview.
// Ways in and out, speed, colour, masks and keying have panels of their own (see ../fx.ts).
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { faBarsProgress, faClosedCaptioning, faFont, faImage, faMusic, faPanorama, faShapes, faTowerBroadcast, faVideo, faWandMagicSparkles, faWaveSquare } from '@fortawesome/free-solid-svg-icons';
import type { ItemType, Props } from '../doc';
import { EFFECTS } from '../fx';

export type Kind = ItemType | 'captions';
export type Field =
  | { key: string; label: string; kind: 'select'; options: { value: string; label: string }[] }
  | { key: string; label: string; kind: 'number'; min: number; max: number; step: number; unit?: string; def: number }
  | { key: string; label: string; kind: 'color' }
  /** a colour that can also be none ('' in the settings) */
  | { key: string; label: string; kind: 'colorOpt' }
  | { key: string; label: string; kind: 'text' }
  | { key: string; label: string; kind: 'toggle' }
  | { key: string; label: string; kind: 'asset'; of: 'image' | 'video' | 'audio' };
/** shown only when this says so (a solid background has a colour, the moving ones do not) */
type Shown = Field & { when?: (p: Props) => boolean };

const num = (key: string, label: string, min: number, max: number, step: number, def: number, unit?: string): Field => ({ key, label, kind: 'number', min, max, step, def, unit });
const has = (k: string) => (p: Props) => typeof p[k] === 'number' ? (p[k] as number) > 0 : !!p[k];

export const FONT_OPTIONS = [
  { value: 'tlis', label: 'TLIS' }, { value: 'anton', label: 'Anton' }, { value: 'inter', label: 'Inter' }, { value: 'bebas', label: 'Bebas Neue' }, { value: 'montserrat', label: 'Montserrat' },
  { value: 'oswald', label: 'Oswald' }, { value: 'poppins', label: 'Poppins' }, { value: 'playfair', label: 'Playfair' }, { value: 'caveat', label: 'Caveat (ručné)' }, { value: 'mono', label: 'Roboto Mono' },
];

export const FIELDS: Record<Kind, Shown[]> = {
  background: [
    { key: 'style', label: 'Štýl', kind: 'select', options: [{ value: 'eter', label: 'Éter: červené svetlo' }, { value: 'vlna', label: 'Vlna: čierna a žiara' }, { value: 'citat', label: 'Citát: papier' }, { value: 'solid', label: 'Jedna farba' }, { value: 'gradient', label: 'Prechod dvoch farieb' }] },
    { key: 'color', label: 'Farba', kind: 'color', when: (p) => p.style === 'solid' || p.style === 'gradient' },
    { key: 'color2', label: 'Druhá farba', kind: 'color', when: (p) => p.style === 'gradient' },
  ],
  visualizer: [
    { key: 'style', label: 'Tvar', kind: 'select', options: [{ value: 'ring', label: 'Kruh' }, { value: 'bars', label: 'Stena pruhov' }, { value: 'line', label: 'Tenký riadok' }] },
    { key: 'color', label: 'Farba', kind: 'color' },
    { key: 'logo', label: 'Logo v strede', kind: 'toggle', when: (p) => p.style === 'ring' },
  ],
  header: [
    { key: 'color', label: 'Farba textu', kind: 'color' },
    { key: 'tile', label: 'Podklad loga', kind: 'select', options: [{ value: 'red', label: 'Červený' }, { value: 'dark', label: 'Tmavý priesvitný' }, { value: 'none', label: 'Žiadny' }] },
  ],
  captions: [
    { key: 'style', label: 'Štýl', kind: 'select', options: [{ value: 'tlis', label: 'TLIS: ako v pravidlách reels' }, { value: 'bold', label: 'Hrubé: slovo vo farbe hlasu' }, { value: 'reveal', label: 'Postupne: slová pribúdajú' }, { value: 'marker', label: 'Fixka: slovo podfarbené' }, { value: 'box', label: 'Box: titulok na podklade' }, { value: 'outline', label: 'Obrys: duté písmo' }] },
    { key: 'color', label: 'Farba textu', kind: 'color' },
    num('size', 'Veľkosť písma', 30, 200, 2, 88, 'px'),
    { key: 'names', label: 'Meno nad titulkom', kind: 'toggle' },
    { key: 'upper', label: 'Veľké písmená', kind: 'toggle' },
  ],
  text: [
    { key: 'text', label: 'Text', kind: 'text' },
    { key: 'font', label: 'Písmo', kind: 'select', options: FONT_OPTIONS },
    { key: 'color', label: 'Farba', kind: 'color' },
    { key: 'align', label: 'Zarovnanie', kind: 'select', options: [{ value: 'center', label: 'Na stred' }, { value: 'left', label: 'Vľavo' }, { value: 'right', label: 'Vpravo' }] },
    { key: 'upper', label: 'Veľké písmená', kind: 'toggle' },
    { key: 'italic', label: 'Kurzíva', kind: 'toggle' },
    num('spacing', 'Rozostup písmen', -10, 40, 0.5, 1, 'px'),
    num('lineH', 'Výška riadku', 0.7, 2, 0.02, 1.08, '×'),
    num('strokeW', 'Obrys', 0, 30, 1, 0, 'px'),
    { key: 'strokeC', label: 'Farba obrysu', kind: 'color', when: has('strokeW') },
    { key: 'shadow', label: 'Tieň', kind: 'toggle' },
    { key: 'shadowC', label: 'Farba tieňa', kind: 'color', when: (p) => p.shadow === true },
    { key: 'bg', label: 'Podklad', kind: 'colorOpt' },
    { ...num('bgA', 'Krytie podkladu', 0, 1, 0.05, 1, '×'), when: has('bg') },
    { ...num('bgR', 'Zaoblenie podkladu', 0, 80, 1, 14, 'px'), when: has('bg') },
  ],
  progress: [
    { key: 'color', label: 'Farba pruhu', kind: 'color' },
    { key: 'ink', label: 'Farba textu', kind: 'color' },
    { key: 'title', label: 'Názov epizódy', kind: 'toggle' },
  ],
  image: [
    { key: 'asset', label: 'Obrázok', kind: 'asset', of: 'image' },
    { key: 'fit', label: 'V rámiku', kind: 'select', options: [{ value: 'contain', label: 'Celý obrázok' }, { value: 'cover', label: 'Vyplniť (oreže sa)' }, { value: 'fill', label: 'Roztiahnuť' }] },
    num('radius', 'Zaoblenie rohov', 0, 540, 4, 0, 'px'),
  ],
  video: [
    { key: 'asset', label: 'Video', kind: 'asset', of: 'video' },
    { key: 'fit', label: 'V rámiku', kind: 'select', options: [{ value: 'cover', label: 'Vyplniť (oreže sa)' }, { value: 'contain', label: 'Celé video' }, { value: 'fill', label: 'Roztiahnuť' }] },
    num('from', 'Začať od (vo videu)', 0, 36000, 0.1, 0, 's'),
    num('volume', 'Hlasitosť', 0, 2, 0.05, 1, '×'),
    num('radius', 'Zaoblenie rohov', 0, 540, 4, 0, 'px'),
  ],
  audio: [
    { key: 'asset', label: 'Zvuk', kind: 'asset', of: 'audio' },
    num('from', 'Začať od (v nahrávke)', 0, 36000, 0.1, 0, 's'),
    num('volume', 'Hlasitosť', 0, 2, 0.05, 1, '×'),
  ],
  shape: [
    { key: 'shape', label: 'Tvar', kind: 'select', options: [{ value: 'rect', label: 'Obdĺžnik' }, { value: 'circle', label: 'Kruh / elipsa' }, { value: 'tri', label: 'Trojuholník' }, { value: 'star', label: 'Hviezda' }, { value: 'heart', label: 'Srdce' }, { value: 'arrow', label: 'Šípka' }, { value: 'line', label: 'Čiara' }] },
    { key: 'fill', label: 'Výplň', kind: 'color' },
    { key: 'noFill', label: 'Bez výplne', kind: 'toggle', when: (p) => p.shape !== 'line' },
    num('strokeW', 'Obrys', 0, 80, 1, 0, 'px'),
    { key: 'stroke', label: 'Farba obrysu', kind: 'color', when: (p) => has('strokeW')(p) && p.shape !== 'line' },
    { ...num('radius', 'Zaoblenie', 0, 400, 2, 0, 'px'), when: (p) => !p.shape || p.shape === 'rect' },
  ],
  effect: [
    { key: 'style', label: 'Efekt', kind: 'select', options: EFFECTS.map((e) => ({ value: e.id, label: e.label })) },
    num('amount', 'Sila', 0, 1, 0.05, 0.6, '×'),
  ],
};

/** Settings that can change over time (keyframes). */
export const ANIMATABLE = new Set(['x', 'y', 'w', 'h', 'size', 'scale', 'rot', 'opacity', 'volume']);

/** Where it is and how big, for every kind that has a place in the picture. */
export function placeFields(kind: Kind): Field[] {
  if (kind === 'background' || kind === 'audio' || kind === 'effect') return [];
  const media = kind === 'image' || kind === 'video' || kind === 'shape';
  const size: Field[] = media ? [num('w', 'Šírka', 20, 6000, 10, 1080, 'px'), num('h', 'Výška', 20, 6000, 10, 1920, 'px')]
    : kind === 'visualizer' ? [num('size', 'Veľkosť', 0.1, 5, 0.05, 1, '×')]
      : kind === 'text' ? [num('size', 'Veľkosť písma', 10, 900, 2, 74, 'px')]
        : [num('scale', 'Zväčšenie', 0.1, 5, 0.05, 1, '×')];
  return [num('x', 'X', -2000, 3000, 10, media ? 540 : 500, 'px'), num('y', 'Y', -2000, 4000, 10, 960, 'px'), ...size, num('rot', 'Otočenie', -360, 360, 1, 0, '°'), num('opacity', 'Viditeľnosť', 0, 1, 0.05, 1, '×')];
}

export const fieldsOf = (kind: Kind, p: Props) => FIELDS[kind].filter((f) => !f.when || f.when(p));

export const ITEM_ICON: Record<Kind, IconDefinition> = {
  background: faPanorama, visualizer: faWaveSquare, header: faTowerBroadcast, captions: faClosedCaptioning, text: faFont, progress: faBarsProgress, image: faImage, video: faVideo, audio: faMusic,
  shape: faShapes, effect: faWandMagicSparkles,
};

/** The colours offered first: TLIS red and what goes with it. Any other can be typed. */
export const SWATCHES = ['#FFFFFF', '#171717', '#000000', '#96120F', '#E5261C', '#FF5A36', '#FFD447', '#6EE7F0', '#B8F26B', '#F4EEE6'];

/** Ready-made looks for a new text (the Text tab). */
export const TEXT_STYLES: { id: string; label: string; p: Props }[] = [
  { id: 'title', label: 'Nadpis', p: { font: 'anton', size: 110, color: '#FFFFFF', upper: true } },
  { id: 'label', label: 'Štítok', p: { font: 'inter', size: 58, color: '#FFFFFF', upper: true, bg: '#E5261C', bgR: 12 } },
  { id: 'outline', label: 'Obrys', p: { font: 'bebas', size: 140, color: '#E5261C', upper: true, strokeW: 6, strokeC: '#FFFFFF' } },
  { id: 'neon', label: 'Neón', p: { font: 'montserrat', size: 90, color: '#FFE9F0', upper: true, shadow: true, shadowC: '#FF2D55' } },
  { id: 'marker', label: 'Fixka', p: { font: 'inter', size: 64, color: '#111111', upper: false, bg: '#FFD447', bgR: 6 } },
  { id: 'quote', label: 'Citát', p: { font: 'playfair', size: 76, color: '#FFFFFF', upper: false, italic: true, shadow: true, shadowC: '#000000' } },
  { id: 'hand', label: 'Rukou', p: { font: 'caveat', size: 96, color: '#FFFFFF', upper: false } },
  { id: 'type', label: 'Písací stroj', p: { font: 'mono', size: 56, color: '#FFFFFF', upper: false, bg: '#000000', bgA: 0.7, inT: 'type', inMs: 1200 } },
  { id: 'subtitle', label: 'Podnadpis', p: { font: 'oswald', size: 62, color: '#FFFFFF', upper: true, spacing: 6 } },
  { id: 'pop', label: 'Pop', p: { font: 'poppins', size: 96, color: '#FFD447', upper: false, strokeW: 5, strokeC: '#111111', inT: 'pop', inMs: 450 } },
];

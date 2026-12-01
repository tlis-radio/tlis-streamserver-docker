// What a person can change on each kind of item: the right-hand panel is drawn from this list.
// `key` is a setting in `p` that src/remotion/layers.tsx reads. Where the item sits (x, y, size, rotation, opacity)
// is the same list for every kind that has a place (PLACE), and can also be set by dragging its frame in the preview.
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { faBarsProgress, faClosedCaptioning, faFont, faImage, faMusic, faPanorama, faTowerBroadcast, faVideo, faWaveSquare } from '@fortawesome/free-solid-svg-icons';
import type { ItemType, Props } from '../doc';

export type Kind = ItemType | 'captions';
export type Field =
  | { key: string; label: string; kind: 'select'; options: { value: string; label: string }[] }
  | { key: string; label: string; kind: 'number'; min: number; max: number; step: number; unit?: string; def: number }
  | { key: string; label: string; kind: 'color' }
  | { key: string; label: string; kind: 'text' }
  | { key: string; label: string; kind: 'toggle' }
  | { key: string; label: string; kind: 'asset'; of: 'image' | 'video' | 'audio' };
/** shown only when this says so (a solid background has a colour, the moving ones do not) */
type Shown = Field & { when?: (p: Props) => boolean };

const num = (key: string, label: string, min: number, max: number, step: number, def: number, unit?: string): Field => ({ key, label, kind: 'number', min, max, step, def, unit });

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
    { key: 'style', label: 'Štýl', kind: 'select', options: [{ value: 'bold', label: 'Hrubé: slovo vo farbe hlasu' }, { value: 'reveal', label: 'Postupne: slová pribúdajú' }, { value: 'marker', label: 'Fixka: slovo podfarbené' }] },
    { key: 'color', label: 'Farba textu', kind: 'color' },
    num('size', 'Veľkosť písma', 30, 200, 2, 88, 'px'),
    { key: 'names', label: 'Meno nad titulkom', kind: 'toggle' },
    { key: 'upper', label: 'Veľké písmená', kind: 'toggle' },
  ],
  text: [
    { key: 'text', label: 'Text', kind: 'text' },
    { key: 'font', label: 'Písmo', kind: 'select', options: [{ value: 'anton', label: 'Anton (nadpisy)' }, { value: 'inter', label: 'Inter (text)' }] },
    { key: 'color', label: 'Farba', kind: 'color' },
    { key: 'upper', label: 'Veľké písmená', kind: 'toggle' },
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
};

/** Where it is and how big, for every kind that has a place in the picture. */
export function placeFields(kind: Kind): Field[] {
  if (kind === 'background' || kind === 'audio') return [];
  const media = kind === 'image' || kind === 'video';
  const size: Field[] = media ? [num('w', 'Šírka', 20, 6000, 10, 1080, 'px'), num('h', 'Výška', 20, 6000, 10, 1920, 'px')]
    : kind === 'visualizer' ? [num('size', 'Veľkosť', 0.1, 5, 0.05, 1, '×')]
      : kind === 'text' ? [num('size', 'Veľkosť písma', 10, 900, 2, 74, 'px')]
        : kind === 'captions' ? [num('scale', 'Zväčšenie', 0.1, 5, 0.05, 1, '×')]
          : [num('scale', 'Zväčšenie', 0.1, 5, 0.05, 1, '×')];
  return [num('x', 'X', -2000, 3000, 10, media ? 540 : 500, 'px'), num('y', 'Y', -2000, 4000, 10, 960, 'px'), ...size, num('rot', 'Otočenie', -360, 360, 1, 0, '°'), num('opacity', 'Viditeľnosť', 0, 1, 0.05, 1, '×')];
}

export const fieldsOf = (kind: Kind, p: Props) => FIELDS[kind].filter((f) => !f.when || f.when(p));

export const ITEM_ICON: Record<Kind, IconDefinition> = {
  background: faPanorama, visualizer: faWaveSquare, header: faTowerBroadcast, captions: faClosedCaptioning, text: faFont, progress: faBarsProgress, image: faImage, video: faVideo, audio: faMusic,
};

/** The colours offered first: TLIS red and what goes with it. Any other can be typed. */
export const SWATCHES = ['#FFFFFF', '#171717', '#000000', '#96120F', '#E5261C', '#FF5A36', '#FFD447', '#6EE7F0', '#B8F26B', '#F4EEE6'];

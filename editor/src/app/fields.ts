// What a person can change on each kind of layer: the right-hand panel is drawn from this list.
// `key` is a setting in layer.p that src/remotion/layers.tsx reads.
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { faBarsProgress, faClosedCaptioning, faFont, faImage, faTowerBroadcast, faWaveSquare } from '@fortawesome/free-solid-svg-icons';
import type { Layer, LayerType } from '../doc';

export type Field =
  | { key: string; label: string; kind: 'select'; options: { value: string; label: string }[] }
  | { key: string; label: string; kind: 'number'; min: number; max: number; step: number; unit?: string }
  | { key: string; label: string; kind: 'color' }
  | { key: string; label: string; kind: 'text' }
  | { key: string; label: string; kind: 'toggle' };
/** shown only when this says so (a solid background has a colour, the moving ones do not) */
type Shown = Field & { when?: (l: Layer) => boolean };

const y: Field = { key: 'y', label: 'Výška', kind: 'number', min: 0, max: 1920, step: 10, unit: 'px' };

export const FIELDS: Record<LayerType, Shown[]> = {
  background: [
    { key: 'style', label: 'Štýl', kind: 'select', options: [{ value: 'eter', label: 'Éter: červené svetlo' }, { value: 'vlna', label: 'Vlna: čierna a žiara' }, { value: 'citat', label: 'Citát: papier' }, { value: 'solid', label: 'Jedna farba' }, { value: 'gradient', label: 'Prechod dvoch farieb' }] },
    { key: 'color', label: 'Farba', kind: 'color', when: (l) => l.p.style === 'solid' || l.p.style === 'gradient' },
    { key: 'color2', label: 'Druhá farba', kind: 'color', when: (l) => l.p.style === 'gradient' },
  ],
  visualizer: [
    { key: 'style', label: 'Tvar', kind: 'select', options: [{ value: 'ring', label: 'Kruh' }, { value: 'bars', label: 'Stena pruhov' }, { value: 'line', label: 'Tenký riadok' }] },
    { key: 'color', label: 'Farba', kind: 'color' },
    y,
    { key: 'size', label: 'Veľkosť', kind: 'number', min: 0.3, max: 2, step: 0.05, unit: '×' },
    { key: 'logo', label: 'Logo v strede', kind: 'toggle', when: (l) => l.p.style === 'ring' },
  ],
  header: [
    { key: 'color', label: 'Farba textu', kind: 'color' },
    { key: 'tile', label: 'Podklad loga', kind: 'select', options: [{ value: 'red', label: 'Červený' }, { value: 'dark', label: 'Tmavý priesvitný' }, { value: 'none', label: 'Žiadny' }] },
    y,
  ],
  captions: [
    { key: 'style', label: 'Štýl', kind: 'select', options: [{ value: 'bold', label: 'Hrubé: slovo vo farbe hlasu' }, { value: 'reveal', label: 'Postupne: slová pribúdajú' }, { value: 'marker', label: 'Fixka: slovo podfarbené' }] },
    { key: 'color', label: 'Farba textu', kind: 'color' },
    { key: 'size', label: 'Veľkosť písma', kind: 'number', min: 30, max: 200, step: 2, unit: 'px' },
    y,
    { key: 'names', label: 'Meno nad titulkom', kind: 'toggle' },
    { key: 'upper', label: 'Veľké písmená', kind: 'toggle' },
  ],
  text: [
    { key: 'text', label: 'Text', kind: 'text' },
    { key: 'font', label: 'Písmo', kind: 'select', options: [{ value: 'anton', label: 'Anton (nadpisy)' }, { value: 'inter', label: 'Inter (text)' }] },
    { key: 'color', label: 'Farba', kind: 'color' },
    { key: 'size', label: 'Veľkosť písma', kind: 'number', min: 20, max: 600, step: 2, unit: 'px' },
    { key: 'x', label: 'Vodorovne', kind: 'number', min: 0, max: 1080, step: 10, unit: 'px' },
    y,
    { key: 'upper', label: 'Veľké písmená', kind: 'toggle' },
  ],
  progress: [
    { key: 'color', label: 'Farba pruhu', kind: 'color' },
    { key: 'ink', label: 'Farba textu', kind: 'color' },
    y,
    { key: 'title', label: 'Názov epizódy', kind: 'toggle' },
  ],
};

export const fieldsOf = (l: Layer) => FIELDS[l.type].filter((f) => !f.when || f.when(l));

export const LAYER_ICON: Record<LayerType, IconDefinition> = {
  background: faImage, visualizer: faWaveSquare, header: faTowerBroadcast, captions: faClosedCaptioning, text: faFont, progress: faBarsProgress,
};

/** The colours offered first: TLIS red and what goes with it. Any other can be typed. */
export const SWATCHES = ['#FFFFFF', '#171717', '#000000', '#96120F', '#E5261C', '#FF5A36', '#FFD447', '#6EE7F0', '#B8F26B', '#F4EEE6'];

// The TLIS environment as it is deployed: which service runs where, at what address, and who talks to whom.
//
// This is hardcoded on purpose and cannot be edited in the app: it describes the deployment (compose.coolify.yaml and
// the Coolify project on vs03), so it changes in a commit together with the deployment, not by a click.
// Today everything lives on one machine, vs03.

export interface Host { id: string; label: string; address: string; note: string }
export const HOSTS: Host[] = [
  { id: 'vs03', label: 'vs03', address: 'vs03.tlis.sk · 159.195.195.64', note: 'TLIS v3 server, Docker, spravuje Coolify' },
  { id: 'zvon', label: 'Zvonov server', address: 'virtuálny stroj u Zvona', note: 'architektúra zatiaľ neznáma' },
  { id: 'ynet', label: 'Y-Net', address: 'adresa zatiaľ nie je', note: 'plánovaný klaster, čaká na VPN' },
];

/** Which measured link (lib/diag.ts) an edge shows; `audio` and `static` edges have no request counts. */
export type LinkId = 'liquidsoap' | 'ui' | 'website' | 'agent' | 'icecast' | 'cms';

export interface InfraNode {
  id: string;
  label: string;
  /** container = runs in Docker on a host, volume = Docker volume, actor = people or software outside our servers */
  kind: 'container' | 'volume' | 'actor';
  host?: string;
  /** what it is, in one line under the name */
  role: string;
  /** name and port inside the Docker network */
  internal?: string;
  /** address from the internet; `{origin}` is wherever this curator is being served from */
  public?: string;
  about: string;
  /** name of the Coolify resource this runs in; that resource is then this box, not a second one */
  coolify?: string;
  /** not running yet: drawn dashed, never reported as broken */
  planned?: boolean;
  /** what it does on its own, without being asked */
  jobs?: string[];
  x: number; y: number;
}

export const NODES: InfraNode[] = [
  {
    id: 'studio', label: 'Štúdio', kind: 'actor', role: 'živý vstup', x: 0, y: 40,
    about: 'Vysielací softvér v štúdiu alebo v teréne. Pripája sa do Liquidsoapu; keď je pripojený, má prednosť pred automatom.',
    public: 'vs03.tlis.sk:8100 → /studio.mp3, /extra.mp3',
  },
  {
    id: 'browser', label: 'Kurátor v prehliadači', kind: 'actor', role: 'my, prihlásení cez CMS', x: 1240, y: 230,
    about: 'Táto aplikácia v prehliadači členov rádia. Každý klik je požiadavka na Kurátor app.',
  },
  {
    id: 'agents', label: 'Agenti', kind: 'actor', role: 'MCP a API kľúče', x: 1240, y: 340,
    about: 'Skripty a AI agenti, ktorí volajú kurátora s osobným API kľúčom (tlk_…) alebo cez MCP.',
  },
  {
    id: 'liquidsoap', label: 'Liquidsoap', kind: 'container', host: 'vs03', coolify: 'streamserver', role: 'prehráva', x: 300, y: 40,
    internal: 'liquidsoap · harbor :8100', public: 'vs03.tlis.sk:8100 (vstup zo štúdia)',
    about: 'Jediný, kto naozaj hrá. Berie štúdio, inak sa pýta playoutu, čo má hrať ďalej, a posiela zvuk do Icecastu.',
    jobs: ['každé 2 s sa pýta na /cue', 'po skladbe si pýta ďalšiu (/next) a hlási odohratú (/played)', 'hlási, či je pripojené štúdio (/live)', 'nahráva hlavný stream po hodinách do /replay'],
  },
  {
    id: 'icecast', label: 'Icecast', kind: 'container', host: 'vs03', coolify: 'streamserver', role: 'vysiela poslucháčom', x: 640, y: 40,
    internal: 'icecast:8000', public: '{origin}/stream/<mount>.mp3',
    about: 'Streamovací server. Liquidsoap doň posiela zvuk, poslucháči sa naň pripájajú.',
  },
  {
    id: 'listeners', label: 'Poslucháči', kind: 'actor', role: 'rádiá, prehrávače, tlis.sk', x: 1240, y: 40,
    about: 'Každý, kto má práve otvorený stream: prehrávač na tlis.sk, aplikácie, internetové rádiá.',
  },
  {
    id: 'replay', label: 'replay', kind: 'volume', host: 'vs03', role: 'volume /replay', x: 480, y: 150,
    about: 'Hodinové nahrávky hlavného streamu. Zapisuje Liquidsoap, číta a po pár dňoch maže Kurátor app.',
  },
  {
    id: 'playout', label: 'Kurátor playout', kind: 'container', host: 'vs03', coolify: 'streamserver', role: 'odpovedá Liquidsoapu', x: 300, y: 190,
    internal: 'scheduler-playout:3000', public: 'žiadna, len vnútorná sieť',
    about: 'Polovica kurátora, ktorá len odpovedá Liquidsoapu (/api/liquidsoap/*). Je oddelená, aby pomalá aplikácia nikdy nezdržala vysielanie.',
    jobs: ['každých 15 s zapíše počty požiadaviek a tep do SQLite'],
  },
  {
    id: 'web', label: 'Kurátor app', kind: 'container', host: 'vs03', coolify: 'streamserver', role: 'táto aplikácia a jej API', x: 640, y: 250,
    internal: 'scheduler:3000', public: '{origin}',
    about: 'Druhá polovica kurátora: toto rozhranie, jeho API, verejné „práve hrá“ pre tlis.sk a úlohy na pozadí.',
    jobs: ['každých 30 s číta poslucháčov z Icecastu', 'raz za hodinu maže staré nahrávky', 'každých 15 s zapíše počty požiadaviek a tep do SQLite', 'raz za minútu overí, či odpovedá tlis.sk'],
  },
  {
    id: 'data', label: 'scheduler-data', kind: 'volume', host: 'vs03', role: 'volume /data', x: 320, y: 470,
    about: 'SQLite kurátora a zvuková knižnica. Zdieľajú ho Kurátor playout a Kurátor app, Liquidsoap z neho číta súbory (len na čítanie).',
  },
  {
    id: 'cms', label: 'CMS', kind: 'container', host: 'vs03', coolify: 'Directus', role: 'Directus', x: 640, y: 400,
    public: 'https://cms.tlis.sk',
    about: 'Directus: relácie, epizódy, členovia, štatistiky počúvania z webu. Kurátor cezeň prihlasuje a číta z neho štatistiky.',
  },
  {
    id: 'website', label: 'Web tlis.sk', kind: 'container', host: 'vs03', coolify: 'tlis-web', role: 'verejná stránka (cms-web)', x: 880, y: 400,
    public: 'https://tlis.sk',
    about: 'Verejná stránka rádia. Obsah berie z CMS, „práve hrá“ z kurátora, stream z Icecastu.',
  },
  {
    id: 'backup-store', label: 'Zálohy CMS', kind: 'container', host: 'zvon', role: 'cieľ záloh Directusu', x: 1240, y: 640,
    about: 'Sem posiela tlis-backup-tool zálohy CMS. Čo presne tam beží, zatiaľ nevieme.',
  },
  {
    id: 'ynet', label: 'Y-Net server', kind: 'container', host: 'ynet', role: 'plánovaný, čaká na VPN', planned: true, x: 1240, y: 790,
    about: 'Ďalší server, ktorý sa má nainštalovať a spojiť do klastra. Čaká sa na VPN.',
  },
];

export interface InfraEdge {
  id: string; from: string; to: string;
  /** requests = counted by diagnostics, audio = a sound stream, static = a dependency we do not measure */
  kind: 'requests' | 'audio' | 'static';
  link?: LinkId;
  label: string;
  about: string;
}

export const EDGES: InfraEdge[] = [
  { id: 'studio-ls', from: 'studio', to: 'liquidsoap', kind: 'audio', label: 'živý zvuk', about: 'Zvuk zo štúdia do harbor vstupu Liquidsoapu (port 8100). Tečie len počas živého vysielania.' },
  { id: 'ls-ice', from: 'liquidsoap', to: 'icecast', kind: 'audio', label: 'vysielanie', about: 'Hotový zvuk, jeden zdroj na každý mountpoint.' },
  { id: 'ice-listeners', from: 'icecast', to: 'listeners', kind: 'audio', label: 'stream', about: 'MP3 stream ku každému poslucháčovi.' },
  { id: 'ls-playout', from: 'liquidsoap', to: 'playout', kind: 'requests', link: 'liquidsoap', label: 'čo hrať', about: 'Liquidsoap sa pýta kurátora: čo hrať ďalej, čo sa odohralo, či je pripojené štúdio.' },
  { id: 'web-ice', from: 'web', to: 'icecast', kind: 'requests', link: 'icecast', label: 'číta stav', about: 'Kurátor číta z Icecastu, kto počúva a čo hrá.' },
  { id: 'browser-web', from: 'browser', to: 'web', kind: 'requests', link: 'ui', label: 'rozhranie', about: 'Všetko, čo robíme v tejto aplikácii.' },
  { id: 'agents-web', from: 'agents', to: 'web', kind: 'requests', link: 'agent', label: 'API a MCP', about: 'Volania s API kľúčom a cez MCP.' },
  { id: 'website-web', from: 'website', to: 'web', kind: 'requests', link: 'website', label: 'práve hrá', about: 'Stránka tlis.sk sa pýta kurátora, čo práve hrá.' },
  { id: 'web-cms', from: 'web', to: 'cms', kind: 'requests', link: 'cms', label: 'prihlásenie, štatistiky', about: 'Overenie prihlásenia, epizódy a štatistiky počúvania z CMS.' },
  { id: 'website-cms', from: 'website', to: 'cms', kind: 'static', label: 'obsah', about: 'Stránka číta relácie a epizódy z CMS. Kurátor to nemeria.' },
  { id: 'playout-data', from: 'playout', to: 'data', kind: 'static', label: 'SQLite', about: 'Plán, segmenty a história odohraného.' },
  { id: 'web-data', from: 'web', to: 'data', kind: 'static', label: 'SQLite, knižnica', about: 'Plán, knižnica, štatistiky.' },
  { id: 'ls-replay', from: 'liquidsoap', to: 'replay', kind: 'static', label: 'nahráva', about: 'Hodinové nahrávky hlavného streamu.' },
  { id: 'web-replay', from: 'web', to: 'replay', kind: 'static', label: 'prehráva, maže', about: 'Záznamy v aplikácii a ich mazanie po pár dňoch.' },
];

export const address = (text: string | undefined, origin: string) => text?.replace('{origin}', origin);

/**
 * Other resources Coolify runs on the host that we expect to see, by their Coolify name: what they are and whom they
 * talk to. A resource that is not listed still shows up on the map, just without a description or lines.
 * Only connections we know for sure are here; add the rest as they are confirmed.
 */
export const OTHERS: Record<string, { role: string; about: string; talksTo: { to: string; label: string; about: string }[] }> = {
  'radio-ralley': {
    role: 'hra Radio Ralley', about: 'Kartová hra rádia. Prihlasuje hráčov cez CMS.',
    talksTo: [{ to: 'cms', label: 'prihlásenie', about: 'Hráči sa prihlasujú účtom z CMS.' }],
  },
  'web-dev': {
    role: 'vývojová verzia tlis.sk', about: 'Testovacie nasadenie verejnej stránky (cms-web).',
    talksTo: [{ to: 'cms', label: 'obsah', about: 'Číta relácie a epizódy z CMS, rovnako ako ostrá stránka.' }],
  },
  'tlis-bot': { role: 'bot', about: 'Bot rádia.', talksTo: [] },
  'tlis-bot-dev': { role: 'bot, vývojová verzia', about: 'Testovacie nasadenie bota.', talksTo: [] },
  'tlis-backup-tool': {
    role: 'zálohy CMS', about: 'Zálohuje Directus a posiela zálohy na Zvonov server.',
    talksTo: [
      { to: 'cms', label: 'zálohuje', about: 'Berie zálohu Directusu.' },
      { to: 'backup-store', label: 'posiela zálohy', about: 'Zálohy CMS odchádzajú na Zvonov server.' },
    ],
  },
};

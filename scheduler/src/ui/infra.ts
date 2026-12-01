// The TLIS environment as it is deployed: which service runs where, at what address, where its data lives, and who
// talks to whom.
//
// This is hardcoded on purpose and cannot be edited in the app: it describes the deployment (compose.coolify.yaml and
// the Coolify projects on vs03), so it changes in a commit together with the deployment, not by a click.
//
// The picture is laid out on a grid (columns COL, rows ROW) and every line is routed by hand (infraRoute.ts): only
// right angles, no line through a box, no two lines on the same stretch. When you add a box, give it a free cell and
// give its lines a route; `node scripts/check-infra.ts` (see the end of this file) says what collides.
import type { RouteSpec } from './infraRoute';

export interface Host { id: string; label: string; address: string; note: string }
export const HOSTS: Host[] = [
  { id: 'vs03', label: 'vs03', address: 'vs03.tlis.sk · 159.195.195.64', note: 'TLIS v3 server, Docker, spravuje Coolify' },
  { id: 'zvon', label: 'Zvonov server', address: 'virtuálny stroj u Zvona, cez WireGuard', note: 'cieľ záloh' },
  { id: 'ynet', label: 'Y-Net', address: 'adresa zatiaľ nie je', note: 'plánovaný klaster, čaká na VPN' },
];

/** Which measured link (lib/diag.ts) an edge shows; the other edges have no request counts. */
export type LinkId = 'liquidsoap' | 'ui' | 'website' | 'agent' | 'icecast' | 'cms';

export interface InfraNode {
  id: string;
  label: string;
  /** container = runs in Docker on a host, volume = files on a Docker volume, db = a database (a file or a server),
   *  actor = people or services outside our servers */
  kind: 'container' | 'volume' | 'db' | 'actor';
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
  /** a database or a volume: the box whose data it is (it is as alive as its owner) */
  owner?: string;
  /** not running yet: drawn dashed, never reported as broken */
  planned?: boolean;
  /** what it does on its own, without being asked */
  jobs?: string[];
  x: number; y: number;
}

// the grid: boxes are 200 x 58, columns 280 apart, rows 130 apart
const COL = { left: 0, c1: 300, c2: 580, c3: 860, c4: 1140, right: 1500, right2: 1780 };
const ROW = (i: number) => 40 + i * 130;

export const NODES: InfraNode[] = [
  // ---- row 0: the sound, left to right ----
  {
    id: 'studio', label: 'Štúdio', kind: 'actor', role: 'živý vstup', x: COL.left, y: ROW(0),
    about: 'Vysielací softvér v štúdiu alebo v teréne. Pripája sa do Liquidsoapu; keď je pripojený, má prednosť pred automatom.',
    public: 'vs03.tlis.sk:8100 → /studio.mp3, /extra.mp3',
  },
  {
    id: 'liquidsoap', label: 'Liquidsoap', kind: 'container', host: 'vs03', coolify: 'streamserver', role: 'prehráva', x: COL.c1, y: ROW(0),
    internal: 'liquidsoap · harbor :8100', public: 'vs03.tlis.sk:8100 (vstup zo štúdia)',
    about: 'Jediný, kto naozaj hrá. Berie štúdio, inak sa pýta playoutu, čo má hrať ďalej, a posiela zvuk do Icecastu.',
    jobs: ['každé 2 s sa pýta na /cue', 'po skladbe si pýta ďalšiu (/next) a hlási odohratú (/played)', 'hlási, či je pripojené štúdio (/live)', 'nahráva hlavný stream po hodinách do /replay'],
  },
  {
    id: 'icecast', label: 'Icecast', kind: 'container', host: 'vs03', coolify: 'streamserver', role: 'vysiela poslucháčom', x: COL.c3, y: ROW(0),
    internal: 'icecast:8000', public: '{origin}/stream/<mount>.mp3',
    about: 'Streamovací server. Liquidsoap doň posiela zvuk, poslucháči sa naň pripájajú.',
  },
  {
    id: 'listeners', label: 'Poslucháči', kind: 'actor', role: 'rádiá, prehrávače, tlis.sk', x: COL.right, y: ROW(0),
    about: 'Každý, kto má práve otvorený stream: prehrávač na tlis.sk, aplikácie, internetové rádiá.',
  },

  // ---- rows 1-3: the curator ----
  {
    id: 'playout', label: 'Kurátor playout', kind: 'container', host: 'vs03', coolify: 'streamserver', role: 'odpovedá Liquidsoapu', x: COL.c1, y: ROW(1),
    internal: 'scheduler-playout:3000', public: 'žiadna, len vnútorná sieť',
    about: 'Polovica kurátora, ktorá len odpovedá Liquidsoapu (/api/liquidsoap/*). Je oddelená, aby pomalá aplikácia nikdy nezdržala vysielanie.',
    jobs: ['každých 15 s zapíše počty požiadaviek a tep do SQLite'],
  },
  {
    id: 'replay', label: 'Záznamy', kind: 'volume', host: 'vs03', owner: 'liquidsoap', role: 'volume /replay', x: COL.c2, y: ROW(1),
    about: 'Hodinové nahrávky hlavného streamu. Zapisuje Liquidsoap, číta a po pár dňoch maže Kurátor app.',
  },
  {
    id: 'agents', label: 'Agenti', kind: 'actor', role: 'MCP a API kľúče', x: COL.right, y: ROW(1),
    about: 'Skripty a AI agenti, ktorí volajú kurátora s osobným API kľúčom (tlk_…) alebo cez MCP.',
  },
  {
    id: 'data', label: 'Kurátor DB', kind: 'db', host: 'vs03', owner: 'web', role: 'SQLite + zvuková knižnica', x: COL.c1, y: ROW(2),
    about: 'Databáza kurátora (SQLite): plán vysielania, segmenty, história odohraného, poslucháči, prepisy archívu a highlighty. Na tom istom volume je zvuková knižnica. Zdieľajú ho Kurátor playout a Kurátor app, Liquidsoap z neho číta súbory.',
  },
  {
    id: 'web', label: 'Kurátor app', kind: 'container', host: 'vs03', coolify: 'streamserver', role: 'táto aplikácia a jej API', x: COL.c3, y: ROW(2),
    internal: 'scheduler:3000', public: '{origin}',
    about: 'Druhá polovica kurátora: toto rozhranie, jeho API, verejné „práve hrá“ pre tlis.sk, fronta prepisov a úlohy na pozadí.',
    jobs: ['každých 30 s číta poslucháčov z Icecastu', 'raz za hodinu maže staré nahrávky', 'každých 15 s zapíše počty požiadaviek a tep do SQLite', 'raz za minútu overí, či odpovedá tlis.sk', 'drží frontu prepisov a rozdáva z nej prácu'],
  },
  {
    id: 'browser', label: 'Kurátor v prehliadači', kind: 'actor', role: 'my, prihlásení cez CMS', x: COL.right, y: ROW(2),
    about: 'Táto aplikácia v prehliadači členov rádia. Každý klik je požiadavka na Kurátor app.',
  },
  {
    id: 'transcribe', label: 'Prepisovač', kind: 'container', host: 'vs03', coolify: 'streamserver', role: 'prepis archívu (Whisper)', x: COL.c4, y: ROW(3),
    internal: 'transcribe (bez portu, len sa pýta)', public: 'žiadna',
    about: 'Worker, ktorý prepisuje archív na text s časmi slov a rozpoznáva rečníkov. Sám si pýta prácu od Kurátor app, epizódu po epizóde, a posiela späť vety. Má nízku prioritu, aby neobmedzil vysielanie.',
    jobs: ['každých 15 s sa pýta na ďalšiu epizódu', 'počas prepisu každých 10 s posiela nové vety a postup'],
  },

  // ---- rows 3-7: the website, the CMS and what hangs on them ----
  {
    id: 'analytics', label: 'Analytika webu', kind: 'actor', role: 'Umami · analytics.webenta.sk', x: COL.left, y: ROW(3),
    public: 'https://analytics.webenta.sk',
    about: 'Návštevnosť verejnej stránky (Umami u Webenty). Stránka tam posiela zobrazenia; kurátor si odtiaľ raz za minútu číta, koľko ľudí je práve na webe a koľko ich prišlo za 24 hodín (prihlasuje sa vlastným používateľom, ktorý smie len čítať).',
  },
  {
    id: 'discord', label: 'Discord', kind: 'actor', role: 'server rádia', x: COL.left, y: ROW(4),
    about: 'Discord server rádia. Bot tam posiela pesničky dňa, výročia epizód, kalendár a hlášky; zálohovací nástroj tam hlási výsledok zálohy.',
  },
  {
    id: 'bot', label: 'TLIS Bot', kind: 'container', host: 'vs03', coolify: 'tlis-bot', role: 'Discord bot', x: COL.c1, y: ROW(4),
    about: 'Discord bot rádia (Python). Každú minútu si zapíše, čo práve hrá, raz denne vyberie pesničky a epizódy z rovnakého dňa v minulých rokoch, drží kalendár a hlášky pre !TLIS.',
    jobs: ['každú minútu (4:00–22:00) číta z tlis.sk, čo práve hrá', 'raz denne o 2:00 číta epizódy z CMS', 'raz denne čistí blacklist a staré pesničky', 'číta Google kalendár rádia'],
  },
  {
    id: 'website', label: 'Web tlis.sk', kind: 'container', host: 'vs03', coolify: 'tlis-web', role: 'verejná stránka (cms-web)', x: COL.c2, y: ROW(4),
    public: 'https://tlis.sk',
    about: 'Verejná stránka rádia. Obsah berie z CMS, „práve hrá“ z kurátora, stream z Icecastu. Jej /api/stream číta aj bot.',
  },
  {
    id: 'cms', label: 'CMS', kind: 'container', host: 'vs03', coolify: 'Directus', role: 'Directus', x: COL.c3, y: ROW(4),
    public: 'https://cms.tlis.sk',
    about: 'Directus: relácie, epizódy s audiom, členovia, štatistiky počúvania z webu. Kurátor cezeň prihlasuje, číta štatistiky a berie z neho audio na prepis.',
  },
  {
    id: 'cms-db', label: 'CMS DB', kind: 'db', host: 'vs03', owner: 'cms', role: 'SQLite + nahraté súbory', x: COL.c4, y: ROW(4),
    about: 'Databáza Directusu a jeho volume s nahratými súbormi: obrázky a všetky epizódy archívu (stovky hodín mp3). Toto je to, čo sa zálohuje.',
  },
  {
    id: 'gcal', label: 'Google kalendár', kind: 'actor', role: 'kalendár rádia', x: COL.left, y: ROW(5),
    about: 'Kalendár rádia v Google. Bot z neho číta udalosti a drží ich v kanáli na Discorde.',
  },
  {
    id: 'bot-db', label: 'Bot DB', kind: 'db', host: 'vs03', owner: 'bot', role: 'SQLite · volume tlis-data', x: COL.c1, y: ROW(5),
    about: 'Stav bota: pesničky zahrané počas dňa, denné snímky epizód, blacklist, hlášky a ich autori. Na tom istom volume sú fotky k hláškam.',
  },
  {
    id: 'backup', label: 'Zálohovanie', kind: 'container', host: 'vs03', coolify: 'tlis-backup-tool', role: 'tlis-backup-tool', x: COL.c4, y: ROW(6),
    about: 'Kopíruje dáta CMS (databázu, nahraté súbory, rozšírenia) cez WireGuard a rsync na Zvonov server a výsledok hlási na Discord.',
  },
  {
    id: 'backup-store', label: 'Zálohy CMS', kind: 'volume', host: 'zvon', role: 'kópia dát Directusu', x: COL.right, y: ROW(6),
    about: 'Sem zálohovací nástroj kopíruje dáta CMS. Čo presne tam beží a koľko verzií sa drží, zatiaľ nevieme.',
  },
  {
    id: 'web-dev', label: 'web-dev', kind: 'container', host: 'vs03', coolify: 'web-dev', role: 'vývojová verzia tlis.sk', x: COL.c1, y: ROW(6),
    about: 'Testovacie nasadenie verejnej stránky. Je zapojené rovnako ako ostrá stránka (obsah z CMS), čiary preto nemá.',
  },
  {
    id: 'bot-dev', label: 'tlis-bot-dev', kind: 'container', host: 'vs03', coolify: 'tlis-bot-dev', role: 'vývojová verzia bota', x: COL.c2, y: ROW(6),
    about: 'Testovacie nasadenie bota s vlastnou databázou. Je zapojené rovnako ako ostrý bot, čiary preto nemá.',
  },
  {
    id: 'ralley', label: 'Radio Ralley', kind: 'container', host: 'vs03', coolify: 'radio-ralley', role: 'kartová hra rádia', x: COL.c3, y: ROW(6),
    about: 'Kartová hra rádia. Hráčov prihlasuje účtom z CMS.',
  },
  {
    id: 'ralley-db', label: 'Ralley dáta', kind: 'db', host: 'vs03', owner: 'ralley', role: 'volume radio-ralley-data', x: COL.c3, y: ROW(7),
    about: 'Stav hry Radio Ralley na vlastnom volume.',
  },

  // ---- Y-Net: planned ----
  {
    id: 'ynet-worker', label: 'Y-Net worker', kind: 'container', host: 'ynet', role: 'prepis a embeddingy', planned: true, x: COL.right, y: ROW(3),
    about: 'Ten istý prepisovač na silnejšom stroji, plus výpočet embeddingov. Prácu si bude pýtať od Kurátor app rovnako ako prepisovač na vs03. Čaká na VPN.',
  },
  {
    id: 'ynet-embed', label: 'Embeddingy', kind: 'db', host: 'ynet', role: 'vektory archívu', planned: true, x: COL.right2, y: ROW(3),
    about: 'Vektorová databáza: embeddingy zvuku a textu archívu. Zatiaľ sa nikde neukladajú.',
  },
  {
    id: 'ynet-reco', label: 'Odporúčania', kind: 'container', host: 'ynet', role: 'odporúčací systém', planned: true, x: COL.right2, y: ROW(4),
    about: 'Odporúčanie epizód a segmentov nad embeddingmi. Plánované.',
  },
];

export interface InfraEdge extends RouteSpec {
  id: string; from: string; to: string;
  /** requests = counted by diagnostics (link) or by its own feed, audio = a sound stream, static = a dependency we do not measure */
  kind: 'requests' | 'audio' | 'static';
  link?: LinkId;
  label: string;
  about: string;
  /** does not exist yet */
  planned?: boolean;
}

export const EDGES: InfraEdge[] = [
  // the sound
  { id: 'studio-ls', from: 'studio', to: 'liquidsoap', kind: 'audio', route: 'h', label: 'živý zvuk', about: 'Zvuk zo štúdia do harbor vstupu Liquidsoapu (port 8100). Tečie len počas živého vysielania.' },
  { id: 'ls-ice', from: 'liquidsoap', to: 'icecast', kind: 'audio', route: 'h', label: 'vysielanie', about: 'Hotový zvuk, jeden zdroj na každý mountpoint.' },
  { id: 'ice-listeners', from: 'icecast', to: 'listeners', kind: 'audio', route: 'h', label: 'stream', about: 'MP3 stream ku každému poslucháčovi.' },
  { id: 'ls-replay', from: 'liquidsoap', to: 'replay', kind: 'static', route: 'hv', a: 16, label: 'nahráva', about: 'Hodinové nahrávky hlavného streamu.' },
  // the curator
  { id: 'ls-playout', from: 'liquidsoap', to: 'playout', kind: 'requests', link: 'liquidsoap', route: 'v', label: 'čo hrať', about: 'Liquidsoap sa pýta kurátora: čo hrať ďalej, čo sa odohralo, či je pripojené štúdio.' },
  { id: 'playout-data', from: 'playout', to: 'data', kind: 'static', route: 'v', label: 'SQLite', about: 'Plán, segmenty a história odohraného.' },
  { id: 'web-data', from: 'web', to: 'data', kind: 'static', route: 'h', label: 'plán, knižnica, prepisy', about: 'Plán, knižnica, štatistiky, prepisy archívu a highlighty.' },
  { id: 'web-ice', from: 'web', to: 'icecast', kind: 'requests', link: 'icecast', route: 'v', at: 0.72, label: 'číta stav', about: 'Kurátor číta z Icecastu, kto počúva a čo hrá.' },
  { id: 'web-replay', from: 'web', to: 'replay', kind: 'static', route: 'vh', a: -50, label: 'prehráva, maže', about: 'Záznamy v aplikácii a ich mazanie po pár dňoch.' },
  { id: 'agents-web', from: 'agents', to: 'web', kind: 'requests', link: 'agent', route: 'hvh', lane: 1410, b: -18, label: 'API a MCP', about: 'Volania s API kľúčom a cez MCP.' },
  { id: 'browser-web', from: 'browser', to: 'web', kind: 'requests', link: 'ui', route: 'h', label: 'rozhranie', about: 'Všetko, čo robíme v tejto aplikácii.' },
  { id: 'ynet-web', from: 'ynet-worker', to: 'web', kind: 'static', planned: true, route: 'hvh', lane: 1410, b: 18, label: 'pýta si prácu', about: 'Plánované: worker na Y-Nete si bude pýtať prácu rovnako ako prepisovač na vs03.' },
  { id: 'tr-web', from: 'transcribe', to: 'web', kind: 'requests', route: 'hv', b: 50, label: 'úlohy, vety', about: 'Prepisovač si pýta ďalšiu epizódu, sťahuje jej zvuk (Kurátor app ho berie z CMS) a posiela späť vety s časmi a rečníkmi.' },
  { id: 'web-cms', from: 'web', to: 'cms', kind: 'requests', link: 'cms', route: 'v', at: 0.72, label: 'prihlásenie, dáta, audio', about: 'Overenie prihlásenia, epizódy a štatistiky počúvania z CMS, a audio epizód pre prepisovač.' },
  // the website
  { id: 'website-web', from: 'website', to: 'web', kind: 'requests', link: 'website', route: 'vh', b: 18, label: 'práve hrá', about: 'Stránka tlis.sk sa pýta kurátora, čo práve hrá.' },
  { id: 'website-cms', from: 'website', to: 'cms', kind: 'static', route: 'h', label: 'obsah', about: 'Stránka číta relácie a epizódy z CMS. Kurátor to nemeria.' },
  { id: 'website-analytics', from: 'website', to: 'analytics', kind: 'static', route: 'vh', a: -50, label: 'návštevnosť', about: 'Stránka posiela zobrazenia do Umami u Webenty.' },
  { id: 'cms-db', from: 'cms', to: 'cms-db', kind: 'static', route: 'h', label: 'dáta', about: 'Directus si drží databázu a nahraté súbory (vrátane audia epizód) na vlastných volumoch.' },
  { id: 'backup-cmsdb', from: 'backup', to: 'cms-db', kind: 'static', route: 'v', label: 'číta', about: 'Zálohovací nástroj má dáta CMS pripojené na čítanie.' },
  { id: 'backup-store', from: 'backup', to: 'backup-store', kind: 'static', route: 'h', label: 'rsync cez WireGuard', about: 'Kópia dát CMS odchádza cez WireGuard a rsync na Zvonov server.' },
  // the bot
  { id: 'bot-website', from: 'bot', to: 'website', kind: 'static', route: 'h', label: 'čo hrá', about: 'Bot každú minútu (4:00–22:00) číta z tlis.sk/api/stream, čo práve hrá.' },
  { id: 'bot-cms', from: 'bot', to: 'cms', kind: 'static', route: 'vhv', a: 50, lane: 654, b: -40, label: 'epizódy', about: 'Bot raz denne číta epizódy z CMS: čo sa vysielalo v ten istý deň pred mesiacmi a rokmi.' },
  { id: 'bot-db', from: 'bot', to: 'bot-db', kind: 'static', route: 'v', label: 'SQLite', about: 'Pesničky dňa, snímky epizód, blacklist, hlášky.' },
  { id: 'bot-discord', from: 'bot', to: 'discord', kind: 'static', route: 'h', label: 'správy', about: 'Bot posiela na Discord pesničky dňa, výročia epizód, kalendár a hlášky a odpovedá na príkazy.' },
  { id: 'bot-gcal', from: 'bot', to: 'gcal', kind: 'static', route: 'hvh', a: 14, lane: 250, label: 'udalosti', about: 'Bot číta kalendár rádia (len na čítanie, cez service account).' },
  // the rest
  { id: 'ralley-cms', from: 'ralley', to: 'cms', kind: 'static', route: 'v', a: 40, b: 40, label: 'prihlásenie', about: 'Hráči sa prihlasujú účtom z CMS.' },
  { id: 'ralley-db', from: 'ralley', to: 'ralley-db', kind: 'static', route: 'v', label: 'stav hry', about: 'Stav hry na vlastnom volume.' },
  { id: 'ynet-embed', from: 'ynet-worker', to: 'ynet-embed', kind: 'static', planned: true, route: 'h', label: 'ukladá', about: 'Plánované: embeddingy archívu.' },
  { id: 'ynet-reco', from: 'ynet-reco', to: 'ynet-embed', kind: 'static', planned: true, route: 'v', label: 'číta', about: 'Plánované: odporúčania nad embeddingmi.' },
];

export const address = (text: string | undefined, origin: string) => text?.replace('{origin}', origin);

/** Where a Coolify resource we do not know yet is put: a row under everything else, left to right. */
export const UNKNOWN_SLOT = (i: number) => ({ x: COL.c1 + (i % 4) * 280, y: ROW(8) + Math.floor(i / 4) * 130 });

/**
 * Resources Coolify runs on the host that are not a box above show up in a row at the bottom, without lines.
 * Give one a description here until it gets a proper place on the map.
 */
export const OTHERS: Record<string, { role: string; about: string; talksTo: { to: string; label: string; about: string }[] }> = {};

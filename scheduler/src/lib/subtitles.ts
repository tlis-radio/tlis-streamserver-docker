// Transcript exports. The JSON is the full record (sentences + every word with its own time), the rest is made from it:
//   srt-words      one cue per word: for word-by-word highlighting in subtitle videos
//   srt-sentences  one cue per sentence
//   vtt            sentences, as WebVTT (the web player's format)
//   txt            plain text with a time in front of every sentence
import type { Sentence } from './transcribe';

export const FORMATS = ['json', 'srt-words', 'srt-sentences', 'vtt', 'txt'] as const;
export type Format = typeof FORMATS[number];

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const stamp = (ms: number, sep: string) => {
  const t = Math.max(0, Math.round(ms));
  return `${pad(Math.floor(t / 3_600_000))}:${pad(Math.floor(t / 60_000) % 60)}:${pad(Math.floor(t / 1000) % 60)}${sep}${pad(t % 1000, 3)}`;
};
const cues = (list: { start: number; end: number; text: string }[]) =>
  list.map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(Math.max(c.end, c.start + 1), ',')}\n${c.text}\n`).join('\n');

export function srtSentences(s: Sentence[]) {
  return cues(s.map((x) => ({ start: x.startMs, end: x.endMs, text: x.text })));
}

/** A word stays on screen until the next one starts (when that is within 300 ms), so the text does not flicker. */
export function srtWords(s: Sentence[]) {
  const words = s.flatMap((x) => x.words.length ? x.words.map((w) => ({ start: w[1], end: w[2], text: w[0] })) : [{ start: x.startMs, end: x.endMs, text: x.text }]);
  return cues(words.map((w, i) => {
    const next = words[i + 1]?.start;
    return { ...w, end: next != null && next > w.end && next - w.end <= 300 ? next : w.end };
  }));
}

export function vtt(s: Sentence[]) {
  return `WEBVTT\n\n${s.map((x) => `${stamp(x.startMs, '.')} --> ${stamp(Math.max(x.endMs, x.startMs + 1), '.')}\n${x.text}\n`).join('\n')}`;
}

export function txt(s: Sentence[], names: Record<string, string> = {}) {
  return s.map((x) => `[${stamp(x.startMs, '.').slice(0, 8)}] ${x.speaker ? `${names[x.speaker] ?? x.speaker}: ` : ''}${x.text}`).join('\n');
}

export function exportTranscript(format: Format, data: { episode: unknown; transcript: unknown; sentences: Sentence[]; speakerNames?: Record<string, string> }): { body: string; type: string; ext: string } {
  switch (format) {
    case 'srt-words': return { body: srtWords(data.sentences), type: 'application/x-subrip; charset=utf-8', ext: 'words.srt' };
    case 'srt-sentences': return { body: srtSentences(data.sentences), type: 'application/x-subrip; charset=utf-8', ext: 'srt' };
    case 'vtt': return { body: vtt(data.sentences), type: 'text/vtt; charset=utf-8', ext: 'vtt' };
    case 'txt': return { body: txt(data.sentences, data.speakerNames), type: 'text/plain; charset=utf-8', ext: 'txt' };
    default: return {
      type: 'application/json; charset=utf-8', ext: 'json',
      // words: [text, startMs, endMs, confidence 0..100]
      // speaker: S1, S2 … per sentence; speakerNames maps them to the names people gave
      body: JSON.stringify({ episode: data.episode, transcript: data.transcript, speakerNames: data.speakerNames ?? {}, sentences: data.sentences }),
    };
  }
}

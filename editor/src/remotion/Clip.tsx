// The one composition every project is drawn with: <Clip doc audioUrl />. The editor's preview (@remotion/player)
// and the renderer (server.mjs) both use exactly this, so what you see is what the MP4 will be.
import React from 'react';
import { AbsoluteFill, Audio, useCurrentFrame, useVideoConfig } from 'remotion';
import { AUDIO0, durationFrames, durationMs, type ClipDoc } from '../doc';
import { fakeSpectrum, useSpectrum, INTER } from './parts';
import { Layers } from './layers';
import { BRAND } from './brand';

/** audioUrl = the cut part of the episode (a blob in the preview, a local address in the render); null = silent sample.
 *  fps = the export's frame rate (the composition takes it from here); the editor always shows 30. */
export type ClipProps = { doc: ClipDoc; audioUrl: string | null; assets?: Record<string, string>; fps?: number };

type A = Record<string, string>;
const NONE: A = {};
const Frame: React.FC<{ doc: ClipDoc; frame: number; fps: number; bands: number[]; bass: number; assets: A }> = ({ doc, frame, fps, bands, bass, assets }) => (
  <Layers s={{ doc, frame, fps, ms: (frame / fps) * 1000, progress: frame / Math.max(1, durationFrames(doc, fps) - 1), bands, bass, assets }} />
);

/** The episode's own sound, with its volume and fades. */
function episodeVolume(doc: ClipDoc, fps: number) {
  const a = doc.audio ?? AUDIO0, dur = durationMs(doc);
  return (f: number) => {
    const ms = (f / fps) * 1000;
    let v = a.volume;
    if (a.in > 0 && ms < a.in) v *= ms / a.in;
    if (a.out > 0 && ms > dur - a.out) v *= Math.max(0, (dur - ms) / a.out);
    return Math.max(0, v);
  };
}

const WithAudio: React.FC<{ doc: ClipDoc; audioUrl: string; assets: A }> = ({ doc, audioUrl, assets }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = useSpectrum(audioUrl, doc, frame, (frame / fps) * 1000, fps);
  return <><Frame doc={doc} frame={frame} fps={fps} assets={assets} {...s} /><Audio src={audioUrl} volume={episodeVolume(doc, fps)} /></>;
};

const Silent: React.FC<{ doc: ClipDoc; assets: A }> = ({ doc, assets }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return <Frame doc={doc} frame={frame} fps={fps} assets={assets} {...fakeSpectrum(doc, (frame / fps) * 1000)} />;
};

export const Clip: React.FC<ClipProps> = ({ doc, audioUrl, assets: given = NONE }) => {
  // the radio's own pictures (watermark) come with the editor, under tlis:<name>
  const assets = React.useMemo(() => ({ ...BRAND, ...given }), [given]);
  return (
  <AbsoluteFill style={{ background: '#000', fontFamily: INTER }}>
    {audioUrl ? <WithAudio doc={doc} audioUrl={audioUrl} assets={assets} /> : <Silent doc={doc} assets={assets} />}
  </AbsoluteFill>
  );
};

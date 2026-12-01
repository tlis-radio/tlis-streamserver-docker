// The one composition every project is drawn with: <Clip doc audioUrl />. The editor's preview (@remotion/player)
// and the renderer (server.mjs) both use exactly this, so what you see is what the MP4 will be.
import React from 'react';
import { AbsoluteFill, Audio, useCurrentFrame } from 'remotion';
import { FPS, durationFrames, type ClipDoc } from '../doc';
import { fakeSpectrum, useSpectrum, INTER } from './parts';
import { Layers } from './layers';

/** audioUrl = the cut part of the episode (a blob in the preview, a local address in the render); null = silent sample */
export type ClipProps = { doc: ClipDoc; audioUrl: string | null; assets?: Record<string, string> };

type A = Record<string, string>;
const NONE: A = {};
const Frame: React.FC<{ doc: ClipDoc; frame: number; bands: number[]; bass: number; assets: A }> = ({ doc, frame, bands, bass, assets }) => (
  <Layers s={{ doc, frame, ms: (frame / FPS) * 1000, progress: frame / Math.max(1, durationFrames(doc) - 1), bands, bass, assets }} />
);

const WithAudio: React.FC<{ doc: ClipDoc; audioUrl: string; assets: A }> = ({ doc, audioUrl, assets }) => {
  const frame = useCurrentFrame();
  const s = useSpectrum(audioUrl, doc, frame, (frame / FPS) * 1000);
  return <><Frame doc={doc} frame={frame} assets={assets} {...s} /><Audio src={audioUrl} /></>;
};

const Silent: React.FC<{ doc: ClipDoc; assets: A }> = ({ doc, assets }) => {
  const frame = useCurrentFrame();
  return <Frame doc={doc} frame={frame} assets={assets} {...fakeSpectrum(doc, (frame / FPS) * 1000)} />;
};

export const Clip: React.FC<ClipProps> = ({ doc, audioUrl, assets = NONE }) => (
  <AbsoluteFill style={{ background: '#000', fontFamily: INTER }}>
    {audioUrl ? <WithAudio doc={doc} audioUrl={audioUrl} assets={assets} /> : <Silent doc={doc} assets={assets} />}
  </AbsoluteFill>
);

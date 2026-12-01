// The one composition every project is drawn with: <Clip doc audioUrl />. The editor's preview (@remotion/player)
// and the renderer (server.mjs) both use exactly this, so what you see is what the MP4 will be.
import React from 'react';
import { AbsoluteFill, Audio, useCurrentFrame } from 'remotion';
import { FPS, durationFrames, type ClipDoc } from '../doc';
import { fakeSpectrum, useSpectrum, INTER } from './parts';
import { templateOf } from './templates';

/** audioUrl = the cut part of the episode (a blob in the preview, a local address in the render); null = silent sample */
export type ClipProps = { doc: ClipDoc; audioUrl: string | null };

const Frame: React.FC<{ doc: ClipDoc; frame: number; bands: number[]; bass: number }> = ({ doc, frame, bands, bass }) => {
  const { Scene } = templateOf(doc.template);
  return <Scene doc={doc} frame={frame} ms={(frame / FPS) * 1000} progress={frame / Math.max(1, durationFrames(doc) - 1)} bands={bands} bass={bass} />;
};

const WithAudio: React.FC<{ doc: ClipDoc; audioUrl: string }> = ({ doc, audioUrl }) => {
  const frame = useCurrentFrame();
  const s = useSpectrum(audioUrl, doc, frame, (frame / FPS) * 1000);
  return <><Frame doc={doc} frame={frame} {...s} /><Audio src={audioUrl} /></>;
};

const Silent: React.FC<{ doc: ClipDoc }> = ({ doc }) => {
  const frame = useCurrentFrame();
  return <Frame doc={doc} frame={frame} {...fakeSpectrum(doc, (frame / FPS) * 1000)} />;
};

export const Clip: React.FC<ClipProps> = ({ doc, audioUrl }) => (
  <AbsoluteFill style={{ background: '#000', fontFamily: INTER }}>
    {audioUrl ? <WithAudio doc={doc} audioUrl={audioUrl} /> : <Silent doc={doc} />}
  </AbsoluteFill>
);

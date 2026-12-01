import React from 'react';
import { Composition } from 'remotion';
import { FPS, HEIGHT, WIDTH, durationFrames, sampleDoc } from '../doc';
import { Clip, type ClipProps } from './Clip';

const sample: ClipProps = { doc: sampleDoc(), audioUrl: null };

// The length comes from the project itself (the part of the episode it was made of).
export const Root: React.FC = () => (
  <Composition
    id="Clip" component={Clip} width={WIDTH} height={HEIGHT} fps={FPS} durationInFrames={durationFrames(sample.doc)} defaultProps={sample}
    calculateMetadata={({ props }) => { const fps = props.fps && props.fps > 0 ? props.fps : FPS; return { fps, durationInFrames: durationFrames(props.doc, fps) }; }}
  />
);

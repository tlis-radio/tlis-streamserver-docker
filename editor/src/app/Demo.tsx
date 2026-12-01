// Development only (`npm run dev`, /editor/?demo): every template side by side on the sample project, with no
// curator behind it. For looking at a template while working on it; it is not part of the built app.
import React, { useEffect, useRef, useState } from 'react';
import { Player } from '@remotion/player';
import { FPS, HEIGHT, WIDTH, durationFrames, sampleDoc } from '../doc';
import { Clip } from '../remotion/Clip';
import { TEMPLATES } from '../remotion/templates';
import { InstaOverlay } from './Insta';

export function Demo() {
  const [insta, setInsta] = useState(false);
  const [zone, setZone] = useState(false);
  const [headline, setHeadline] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.3);
  useEffect(() => {
    const on = () => { if (box.current) setScale(box.current.clientWidth / WIDTH); };
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 10, padding: 12 }}>
      <div className="row">
        <label className="check"><input type="checkbox" checked={insta} onChange={(e) => setInsta(e.target.checked)} />Instagram</label>
        <label className="check"><input type="checkbox" checked={zone} onChange={(e) => setZone(e.target.checked)} />Bezpečná zóna</label>
        <input className="field small" placeholder="Nadpis" value={headline} onChange={(e) => setHeadline(e.target.value)} />
      </div>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 12, justifyContent: 'center' }}>
        {TEMPLATES.map((t, i) => {
          const doc = { ...sampleDoc(t.id), headline, description: 'Ukážkový popis príspevku, ktorý je dlhší než jeden riadok, aby bolo vidno, ako sa skráti. #tlis #radio' };
          return (
            <div key={t.id} className="stage-wrap" style={{ padding: 0, background: 'none' }}><div ref={i === 0 ? box : undefined} className="stage" style={{ cursor: 'default' }}>
              <Player component={Clip} inputProps={{ doc, audioUrl: null }} durationInFrames={durationFrames(doc)} fps={FPS} compositionWidth={WIDTH} compositionHeight={HEIGHT}
                style={{ width: '100%', height: '100%' }} autoPlay loop acknowledgeRemotionLicense />
              <InstaOverlay scale={scale} description={doc.description} insta={insta} zone={zone} />
            </div></div>
          );
        })}
      </div>
    </div>
  );
}

// What a reel looks like inside Instagram, laid over the preview: the buttons on the right, the account, the
// description and the bars at the top and bottom. It is only a guide for the eye (never rendered into the video),
// so you can see that nothing important hides under it. `zone` also draws the box the templates keep to.
// Drawn in video pixels (1080×1920) and scaled with the preview.
import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBookmark, faCamera, faClapperboard, faComment, faEllipsis, faHeart, faHouse, faMagnifyingGlass, faMusic, faPaperPlane, faSquarePlus, faUser } from '@fortawesome/free-solid-svg-icons';
import { HEIGHT, WIDTH } from '../doc';
import { SAFE } from '../remotion/parts';

export function InstaOverlay({ scale, description, insta, zone }: { scale: number; description: string; insta: boolean; zone: boolean }) {
  if (!insta && !zone) return null;
  const text = description.trim() || 'Popis príspevku (napíš ho v karte Projekt)';
  return (
    <div className="insta" style={{ width: WIDTH, height: HEIGHT, transform: `scale(${scale})` }}>
      {zone && (
        <>
          <div className="zone-out" style={{ left: 0, top: 0, width: WIDTH, height: SAFE.top }} />
          <div className="zone-out" style={{ left: 0, top: SAFE.bottom, width: WIDTH, height: HEIGHT - SAFE.bottom }} />
          <div className="zone-out" style={{ left: 0, top: SAFE.top, width: SAFE.left, height: SAFE.bottom - SAFE.top }} />
          <div className="zone-out" style={{ left: SAFE.right, top: SAFE.top, width: WIDTH - SAFE.right, height: SAFE.bottom - SAFE.top }} />
          <div className="zone-box" style={{ left: SAFE.left, top: SAFE.top, width: SAFE.right - SAFE.left, height: SAFE.bottom - SAFE.top }}><span>bezpečná zóna</span></div>
        </>
      )}
      {insta && (
        <>
          <div className="ig-shade-top" />
          <div className="ig-shade-bottom" />
          <div className="ig-top"><span>Reels</span><FontAwesomeIcon icon={faCamera} /></div>
          <div className="ig-side">
            <div><FontAwesomeIcon icon={faHeart} /><span>1 204</span></div>
            <div><FontAwesomeIcon icon={faComment} /><span>38</span></div>
            <div><FontAwesomeIcon icon={faPaperPlane} /><span>112</span></div>
            <div><FontAwesomeIcon icon={faBookmark} /></div>
            <div><FontAwesomeIcon icon={faEllipsis} /></div>
            <div className="ig-audio"><FontAwesomeIcon icon={faMusic} /></div>
          </div>
          <div className="ig-meta">
            <div className="ig-user"><span className="ig-avatar">T</span><b>radiotlis</b><span className="ig-follow">Sledovať</span></div>
            <div className="ig-desc">{text}</div>
            <div className="ig-sound"><FontAwesomeIcon icon={faMusic} /> radiotlis · Pôvodný zvuk</div>
          </div>
          <div className="ig-nav">
            <FontAwesomeIcon icon={faHouse} /><FontAwesomeIcon icon={faMagnifyingGlass} /><FontAwesomeIcon icon={faSquarePlus} /><FontAwesomeIcon icon={faClapperboard} /><FontAwesomeIcon icon={faUser} />
          </div>
        </>
      )}
    </div>
  );
}

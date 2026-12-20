import { useEffect, useState } from 'react';
import type { CloudSession } from '../CloudAuth';
import MobilePortal from './MobilePortal';
import './mobile.css';

export default function MobileWebWorkspace({ cloud }: { cloud: CloudSession }) {
  const framed = new URLSearchParams(window.location.search).get('mobileFrame') === '1';
  const [wide, setWide] = useState(() => window.innerWidth > 700);
  useEffect(() => {
    const resize = () => setWide(window.innerWidth > 700);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const frameUrl = new URL(window.location.href);
  frameUrl.searchParams.set('mobile', '1');
  frameUrl.searchParams.set('mobileFrame', '1');
  return (
    <div className={`mobile-web-preview${wide && !framed ? ' mobile-web-wide' : ''}`}>
      {!framed && (
        <div className="mobile-web-bar">
          <span>Dev · Mobile preview</span>
          <a href="?mobile=0">Web portal</a>
        </div>
      )}
      {wide && !framed ? (
        <iframe
          className="mobile-preview-frame"
          title="Sadhana mobile preview"
          src={frameUrl.toString()}
        />
      ) : (
        <MobilePortal cloud={cloud} />
      )}
    </div>
  );
}

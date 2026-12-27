import { useRef, type PointerEvent } from 'react';
import { visibleMotion } from '../lib/visibleMotion';

function animateKey(element: HTMLDivElement | null) {
  const stopMotion = visibleMotion(element);
  if (!element || typeof IntersectionObserver === 'undefined') return stopMotion;

  // Observe the stationary wrapper so the turning blade can't retrigger the entrance.
  const entrance = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.intersectionRatio >= .55)) return;
    entrance.disconnect();
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      element.classList.add('has-entered');
    }
  }, { threshold: .55 });
  entrance.observe(element);
  return () => {
    entrance.disconnect();
    stopMotion?.();
  };
}

export function FloatingKey() {
  const drag = useRef<{ id: number; x: number; y: number; scale: number } | null>(null);

  function grab(event: PointerEvent<HTMLDivElement>) {
    if (drag.current || event.button !== 0 || !event.isPrimary) return;
    const stage = event.currentTarget;
    stage.setPointerCapture(event.pointerId);
    drag.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      scale: 480 / stage.getBoundingClientRect().width,
    };
    stage.classList.add('is-held');
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    // Follow the pointer closely at first, then resist near the edges of the illustration.
    const x = Math.tanh((event.clientX - start.x) * start.scale / 46);
    const y = Math.tanh((event.clientY - start.y) * start.scale / 30);
    event.currentTarget.style.setProperty('--key-x', String(x));
    event.currentTarget.style.setProperty('--key-y', String(y));
  }

  function release(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    event.currentTarget.classList.remove('is-held');
    event.currentTarget.style.removeProperty('--key-x');
    event.currentTarget.style.removeProperty('--key-y');
  }

  return <div className="platform-key" ref={animateKey} aria-hidden="true">
    <svg className="platform-key-ground" viewBox="0 0 480 350" fill="none">
      <defs>
        <path id="access-key" fillRule="evenodd" clipRule="evenodd" d="
          M54 134 H259 Q267 134 271 125 A88 84 0 1 1 271 195
          Q267 186 259 186 H148 L132 202 Q129 205 126 202 L110 186 H99
          L77 208 Q74 211 71 208 L49 186 H43 Q33 186 33 176 V155
          Q33 151 36 148 L48 136 Q50 134 54 134Z
          M403 160 A38 36 0 1 0 327 160 A38 36 0 1 0 403 160Z"/>
        <clipPath id="key-outline"><use href="#access-key"/></clipPath>
        <linearGradient id="key-glint">
          <stop stopColor="white" stopOpacity="0"/>
          <stop offset=".48" stopColor="white" stopOpacity=".4"/>
          <stop offset=".72" stopColor="white" stopOpacity=".12"/>
          <stop offset="1" stopColor="white" stopOpacity="0"/>
        </linearGradient>
        <linearGradient id="key-channel" x2="0" y2="1">
          <stop stopColor="#0d3ca7"/><stop offset=".48" stopColor="#1966eb"/>
          <stop offset="1" stopColor="#71caff"/>
        </linearGradient>
        <linearGradient id="key-rim" x1="0" x2=".8" y1=".1" y2="1">
          <stop stopColor="#073bbd"/><stop offset=".25" stopColor="#519bff"/>
          <stop offset=".5" stopColor="#e0f8ff"/><stop offset=".74" stopColor="#76bbff"/>
          <stop offset="1" stopColor="#1650d9"/>
        </linearGradient>
        <linearGradient id="key-metal" x1="0" x2="1" y1=".34" y2=".64">
          <stop stopColor="#0d3dad"/><stop offset=".08" stopColor="#74caff"/>
          <stop offset=".16" stopColor="#164fd6"/><stop offset=".3" stopColor="#397fff"/>
          <stop offset=".45" stopColor="#0639aa"/><stop offset=".63" stopColor="#102d97"/>
          <stop offset=".73" stopColor="#79d3ff"/><stop offset=".76" stopColor="#3384ff"/>
          <stop offset=".87" stopColor="#103fb9"/><stop offset=".97" stopColor="#2162f4"/>
          <stop offset="1" stopColor="#a1e2ff"/>
        </linearGradient>
        <linearGradient id="key-face" x1=".39" y1="0" x2=".6" y2="1">
          <stop stopColor="#95e5ff"/><stop offset=".22" stopColor="#3097ff"/>
          <stop offset=".48" stopColor="#1859f1"/><stop offset=".84" stopColor="#113cc7"/>
          <stop offset="1" stopColor="#061e91"/>
        </linearGradient>
        <linearGradient id="key-polish" x1="0" y1=".6" x2="1" y2=".36">
          <stop stopColor="#75eaff" stopOpacity=".55"/><stop offset=".25" stopColor="#fff" stopOpacity="0"/>
          <stop offset=".5" stopColor="#fff" stopOpacity=".18"/><stop offset=".51" stopColor="#fff" stopOpacity=".04"/>
          <stop offset=".76" stopColor="#fff" stopOpacity="0"/><stop offset="1" stopColor="#72dbff" stopOpacity=".54"/>
        </linearGradient>
        <linearGradient id="key-bevel" x2=".18" y2="1">
          <stop stopColor="white"/><stop offset=".4" stopColor="#d7faff"/>
          <stop offset=".65" stopColor="#78beff"/><stop offset="1" stopColor="#438fff"/>
        </linearGradient>
        <radialGradient id="key-shadow">
          <stop stopColor="#1659d8" stopOpacity=".27"/><stop offset="1" stopColor="#4c86fa" stopOpacity="0"/>
        </radialGradient>
        <g id="key-slice" transform="rotate(-28 240 160)">
          <use href="#access-key" fill="url(#key-metal)"/>
        </g>
        <g id="key-surface" transform="rotate(-28 240 160)" strokeLinejoin="round" strokeLinecap="round">
          <use href="#access-key" y="-1" fill="url(#key-face)" stroke="url(#key-bevel)" strokeWidth="4"/>
          <use href="#access-key" y="-1" fill="url(#key-polish)" stroke="white" strokeOpacity=".78"/>
          <g clipPath="url(#key-outline)">
            <path d="M18 168 Q220 182 322 148 T457 94 V60 H18Z" fill="white" opacity=".11"/>
            <rect className="platform-key-glint" x="-185" y="52" width="130" height="210" fill="url(#key-glint)"/>
          </g>
          <path d="M281 125 A80 76 0 0 1 391 93" stroke="white" strokeOpacity=".64" strokeWidth="2"/>
          <ellipse cx="365" cy="159" rx="43" ry="41" stroke="url(#key-rim)" strokeWidth="6"/>
          <ellipse cx="365" cy="159" rx="46" ry="44" stroke="#fff" strokeOpacity=".5"/>
          <path d="M50 151 H255 Q262 151 257 156 L250 163 Q247 166 243 166 H50 Q46 166 46 162 V155 Q46 151 50 151Z"
            fill="url(#key-channel)" stroke="#bceaff" strokeWidth="1.5"/>
          <path d="M53 154 H252" stroke="#052e98" strokeOpacity=".55" strokeWidth="2"/>
          <path d="M59 175 H224" stroke="#b6eaff" strokeOpacity=".55" strokeWidth="1.5"/>
        </g>
      </defs>
      <ellipse className="platform-key-shadow" cx="230" cy="315" rx="191" ry="31" fill="url(#key-shadow)"/>
    </svg>
    <div className="platform-key-stage" onPointerDown={grab} onPointerMove={move}
      onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
      <div className="platform-key-drag">
        <div className="platform-key-float">
          <div className="platform-key-body">
            {/* Both faces and the metal core share a silhouette, spaced along the local Z axis. */}
            {Array.from({ length: 17 }, (_, i) =>
              <svg key={i} viewBox="0 0 480 350" fill="none" style={{ transform: `translateZ(${(i - 8) * .5}cqw)` }}>
                <use href={i === 0 || i === 16 ? '#key-surface' : '#key-slice'}/>
              </svg>)}
            <div className="platform-key-edge"/>
          </div>
        </div>
      </div>
    </div>
  </div>;
}

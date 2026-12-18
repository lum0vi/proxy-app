import { useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { visibleMotion } from '../lib/visibleMotion';
import { usePreferences } from '../lib/preferences';
import { ChatGptIcon, ClaudeIcon, GeminiIcon } from './ModelIcons';

const formats = [
  { label: 'OpenAI', icon: ChatGptIcon, endpoint: '/v1/responses', color: '#475eff', ink: '#1b2147' },
  { label: 'Claude', icon: ClaudeIcon, endpoint: '/v1/messages', color: '#ff7952', ink: '#d95632' },
  { label: 'Gemini', icon: GeminiIcon, endpoint: '/v1beta/models/{model}:generateContent', color: '#1897fa', ink: '#2071f5' },
] as const;

const traces = [
  'M0 238h56l56 -33h42l99 57', 'M0 176h80l34 19h45l91 52', 'M10 328l65 -37h51l80 -46',
  'M111 381l63 -36v-28l60 -35', 'M55 360l88 -51v-24l68 -39', 'M31 114l53 30h33l53 30',
  'M144 8v62l65 37v38', 'M46 66l106 61', 'M201 395v-45l42 -24',
];

// A projection of the API stack. The selector illustrates request formats,
// independently of the live sales and model availability indicators.
export function ApiGatewayVisual() {
  const ru = usePreferences().locale === 'ru';
  const [selected, select] = useState(0);
  const { color, ink, endpoint, icon: Logo } = formats[selected]!;
  return <div ref={visibleMotion} className="api-gateway" style={{ '--glow': color } as CSSProperties}>
    <svg className="chip-scene" viewBox="0 0 560 397" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id="chip-edge">
          <stop stopColor="#747db0"/><stop offset=".08" stopColor="#e4ebff"/><stop offset=".44" stopColor="#b6c0e0"/>
          <stop offset=".5" stopColor="#f8fbff"/><stop offset=".58" stopColor="#9da9d1"/><stop offset=".91" stopColor="#606c96"/><stop offset="1" stopColor="#ccd6f0"/>
        </linearGradient>
        <linearGradient id="chip-porcelain" x1="0" y1="0" x2=".8" y2="1">
          <stop stopColor="#cacfea"/><stop offset=".4" stopColor="#f4f6ff"/><stop offset=".79" stopColor="white"/><stop offset="1" stopColor="#d0dbf5"/>
        </linearGradient>
        <linearGradient id="chip-glass">
          <stop stopColor="var(--glow)"/><stop offset=".09" stopColor="#fafcff"/><stop offset=".12" stopColor="var(--glow)"/>
          <stop offset=".43" stopColor="var(--glow)"/><stop offset=".51" stopColor="#e8faff"/><stop offset=".6" stopColor="var(--glow)"/>
          <stop offset=".83" stopColor="#293497"/><stop offset=".98" stopColor="var(--glow)"/><stop offset="1" stopColor="#fff"/>
        </linearGradient>
        <linearGradient id="chip-deck" x1=".2" y1="0" x2=".8" y2="1">
          <stop stopColor="#a0aff5"/><stop offset=".6" stopColor="#44538f"/><stop offset="1" stopColor="#20254c"/>
        </linearGradient>
        <pattern id="circuit-dots" width="17" height="17" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="currentColor"/></pattern>
        <filter id="chip-blur" x="-60%" y="-85%" width="220%" height="270%"><feGaussianBlur stdDeviation="13"/></filter>
        <path id="chip-surface" d="M-148 -14L-25 -85Q0 -99 25 -85L148 -14Q173 0 148 14L25 85Q0 99 -25 85L-148 14Q-173 0 -148 -14Z"/>
        <path id="chip-wall" d="M-160.5 0Q-160.5 7 -148 14L-25 85Q0 99 25 85L148 14Q160.5 7 160.5 0V22Q160.5 29 148 36L25 107Q0 121 -25 107L-148 36Q-160.5 29 -160.5 22Z"/>
        <g id="chip-pins">{Array.from({ length: 19 }, (_, i) =>
          <path key={i} d={`M${i*6} ${i*3.44}v11`} strokeWidth="2.8" strokeLinecap="round"/>)}</g>
        <g id="chip-traces">{traces.map((d,i) => <g key={i}>
          <path d={d} stroke="currentColor" strokeWidth="1.25" opacity=".39"/>
          <path className="chip-signal" d={d} pathLength="100" stroke="var(--glow)" strokeWidth="2.4" strokeLinecap="round" style={{animationDelay: `-${i * 1.34}s`}}/>
        </g>)}
          {[[56,238],[80,176],[75,291],[174,345],[143,309],[84,144],[144,70],[201,350]].map(([x,y]) =>
            <circle key={x} cx={x} cy={y} r="3" fill="var(--bg-elevated)" stroke="currentColor" strokeWidth="1.5"/>)}
        </g>
      </defs>
      <rect width="560" height="397" fill="url(#circuit-dots)" opacity=".38"/>
      <use href="#chip-traces"/><use href="#chip-traces" transform="translate(560) scale(-1 1)"/>
      <g transform="translate(280 264)">
        <use href="#chip-surface" transform="translate(0 28) scale(1.05)" filter="url(#chip-blur)" fill="#1c2057" opacity=".32"/>
        <use href="#chip-wall" fill="url(#chip-edge)"/><use href="#chip-surface" fill="url(#chip-deck)" stroke="#d4e4ff" strokeWidth="2"/>
        <use href="#chip-surface" transform="scale(.91)" fill="#171d4c" stroke="var(--glow)" strokeWidth="3"/>
        <use href="#chip-pins" transform="translate(142 22) scale(-1 1)" stroke="#29345d"/>
        {[0,1,2].map(n => <circle key={n} cx={-50 - n * 10} cy={82 - n * 5.7} r="3" fill="#222c55" stroke="#fff"/>)}
        <circle cx="-50" cy="82" r="2" fill="#37ffca"/>
        <text transform="matrix(.92 .53 0 1 -136 37)" fill="#333b64" fontSize="12" fontWeight="750" letterSpacing="2">KsApi</text>
      </g>
      <g transform="translate(280 207)">
        <use href="#chip-surface" transform="translate(0 22)" fill="var(--glow)" filter="url(#chip-blur)"/>
        <use href="#chip-wall" fill="url(#chip-glass)" stroke="var(--glow)"/>
        <use href="#chip-surface" fill="var(--glow)" stroke="#fff" strokeWidth="2"/>
        <use href="#chip-surface" transform="scale(.91)" stroke="#ffffffab" strokeWidth="2"/>
        <use href="#chip-pins" transform="translate(-142 22)" stroke="white" opacity=".34"/>
        <use href="#chip-pins" transform="translate(142 22) scale(-1 1)" stroke="white" opacity=".22"/>
      </g>
      <g className="chip-top">
        <g transform="translate(280 133)">
          <use href="#chip-surface" transform="translate(0 42) scale(.93)" fill="#161c4d" filter="url(#chip-blur)" opacity=".62"/>
          <use href="#chip-wall" transform="translate(0 4)" fill="url(#chip-glass)" stroke="#ffffff90"/>
          <use href="#chip-wall" fill="url(#chip-edge)" stroke="#7584af"/>
          <use href="#chip-surface" fill="url(#chip-porcelain)" stroke="white" strokeWidth="3"/>
          <use href="#chip-surface" transform="scale(.94)" stroke="#a3b3db" strokeWidth="1"/>
          <use href="#chip-surface" transform="scale(.93)" stroke="#ffffff" strokeWidth="2"/>
          <g transform="translate(-63 -47) scale(1 .73)" color={ink} key={selected} className="chip-logo"><Logo size={126}/></g>
        </g>
      </g>
    </svg>
    <div className="gateway-selector" role="group" aria-label={ru ? 'Формат запросов' : 'Request format'}>
      {formats.map(({ label, icon: Icon }, index) => <button key={label} aria-pressed={selected === index} onClick={() => select(index)}><Icon size={18}/>{label}</button>)}
    </div>
    <Link className="gateway-endpoint" to="/docs#api"><code aria-live="polite"><b>POST</b> {endpoint}</code><ArrowUpRight size={14}/></Link>
  </div>;
}

/// <reference types="vite/client" />
import { ChatGptIcon, ClaudeIcon, GeminiIcon } from '../ModelIcons';
import { planes, project } from './orbits';
import { animatePlanet, satelliteTransform } from './animate';
import deepseek from './deepseek.svg';
import grok from './grok.svg';
import kimi from './kimi.svg';
import './planet.css';

// Additional brand marks from @lobehub/icons-static-svg 1.107.0 (MIT).
const services = [
  { name: 'OpenAI', icon: <ChatGptIcon size={34}/> },
  { name: 'DeepSeek', icon: <img alt="" src={deepseek}/> },
  { name: 'Gemini', icon: <GeminiIcon size={34}/> },
  { name: 'Claude', icon: <ClaudeIcon size={34}/> },
  { name: 'Grok', icon: <img alt="" src={grok}/> },
  { name: 'Kimi', icon: <img alt="" src={kimi}/> },
];

export function Planet({ ru }: { ru: boolean }) {
  const label = ru
    ? 'Планета KsApi. Вращайте планету и спутники отдельно или вместе с зажатым Shift'
    : 'KsApi planet. Drag the planet and satellites separately or hold Shift to spin both';
  return <div className="planet-stage" ref={animatePlanet} role="img"
    aria-label={`${label}. ${services.map(service => service.name).join(', ')}`}>
    <svg className="planet-orbits" viewBox="-280 -192 560 397" aria-hidden="true">
      {planes.map(plane => {
        const r = plane.radius;
        return <g key={r} transform={`rotate(${plane.roll})`}>
          <g className="planet-track" transform={`scale(1 ${Math.sin(plane.inclination)})`}>
            <path d={`M-${r} 0a${r} ${r} 0 0 1 ${2*r} 0`} opacity=".55"/>
            <path d={`M-${r} 0a${r} ${r} 0 0 0 ${2*r} 0`}/>
          </g>
          <circle cx={-r} r="3.3"/><circle cx={r} r="3.3"/>
        </g>;
      })}
    </svg>
    <div className="planet-sphere">
      <canvas width="400" height="400"/>
      <span>KsApi</span>
    </div>
    {services.map(({ name, icon }, i) => {
      const position = project(planes[Math.floor(i / 2)]!, 0, 0);
      return <div key={name} className="planet-satellite" data-service={name}
        style={{ transform: satelliteTransform(position, i % 2 === 0 ? 1 : -1) }}>{icon}</div>;
    })}
  </div>;
}

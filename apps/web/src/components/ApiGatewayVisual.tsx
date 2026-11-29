import { useState } from 'react';
import { ArrowRight, Code2, Film, Image, KeyRound, Layers3, Pause, Play, Sparkles, Terminal } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePreferences } from '../lib/preferences';
import { ChatGptIcon, ClaudeIcon } from './ModelIcons';

/** A diagram of supported formats, not a live traffic or availability indicator. */
export function ApiGatewayVisual() {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const [paused, setPaused] = useState(false);
  return <div className={`api-gateway${paused ? ' is-paused' : ''}`}>
    <div className="gateway-heading"><span><Code2 size={14}/>{ru ? 'СОВМЕСТИМОСТЬ API' : 'API COMPATIBILITY'}</span>
      <button type="button" className="gateway-motion" aria-pressed={paused}
        aria-label={ru ? (paused ? 'Включить анимацию API' : 'Приостановить анимацию API') : (paused ? 'Play API animation' : 'Pause API animation')}
        onClick={() => setPaused(value => !value)}>{paused ? <Play size={14}/> : <Pause size={14}/>}</button>
    </div>
    <div className="gateway-map" aria-hidden="true">
      <svg className="gateway-wires" viewBox="0 0 500 280" fill="none">
        <path className="gateway-wire" d="M70 140H194M238 140H265C300 140 287 48 330 48H353M238 140H353M238 140H265C300 140 287 232 330 232H353"/>
        <path className="gateway-packet" pathLength="100" d="M70 140H194"/>
        <path className="gateway-packet" pathLength="100" d="M238 140H265C300 140 287 48 330 48H353"/>
        <path className="gateway-packet packet-two" pathLength="100" d="M238 140H353"/>
        <path className="gateway-packet packet-three" pathLength="100" d="M238 140H265C300 140 287 232 330 232H353"/>
      </svg>
      <div className="gateway-client"><Terminal size={22}/><small>{ru ? 'Ваш код' : 'Your code'}</small></div>
      <div className="gateway-core"><span className="gateway-orbit"/><KeyRound size={23}/><strong>Ksapi</strong><small>{ru ? 'один ключ' : 'one key'}</small></div>
      <div className="gateway-targets">
        <div><ChatGptIcon size={18}/><span><strong>OpenAI</strong><small>Responses · Chat</small></span></div>
        <div><ClaudeIcon size={18}/><span><strong>Anthropic</strong><small>Messages API</small></span></div>
        <div><Sparkles size={18}/><span><strong>Gemini</strong><small>Generate Content</small></span></div>
      </div>
    </div>
    <div className="gateway-formats"><span><Image size={14}/>{ru ? 'Изображения' : 'Images'}</span><span><Film size={14}/>{ru ? 'Видео' : 'Video'}</span><span><Layers3 size={14}/>SSE · tools</span></div>
    <Link className="gateway-explore" to="/docs#api">{ru ? 'Посмотреть все маршруты API' : 'Explore API endpoints'}<ArrowRight size={15}/></Link>
  </div>;
}

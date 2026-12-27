import { KeyRound, Plus } from 'lucide-react';
import { usePreferences } from '../lib/preferences';
import { visibleMotion } from '../lib/visibleMotion';
import { FloatingKey } from './FloatingKey';
import './platform-benefits.css';

function SpendingChart() {
  const trend = 'M2 50 L23 32 L41 40 L66 14 L85 24 L116 5';
  return <svg className="platform-chart" viewBox="0 0 124 64" fill="none">
    <defs>
      <linearGradient id="spending-fill" x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".23"/>
        <stop offset="1" stopColor="currentColor" stopOpacity="0"/>
      </linearGradient>
    </defs>
    <path className="platform-chart-area" d={trend + ' V64 H2Z'} fill="url(#spending-fill)"/>
    <g stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d={trend} opacity=".14"/>
      <path className="platform-chart-line" d={trend} pathLength="1" strokeDasharray="1"/>
    </g>
    <circle cx="116" cy="5" r="5" fill="currentColor" stroke="var(--bg-elevated)" strokeWidth="2"/>
  </svg>;
}

export function PlatformBenefits() {
  const ru = usePreferences().locale === 'ru';
  const benefits = [
    {
      title: ru ? 'Один ключ' : 'One key',
      text: ru ? 'Единая точка доступа.' : 'A single point of access.',
      preview: <>
        <span className="platform-symbol"><KeyRound strokeWidth={1.85}/></span>
        <div className="platform-token">API KEY<span>••••  ••••  ••••</span></div>
        <i className="platform-status"/>
      </>,
    },
    {
      title: ru ? 'Общий баланс' : 'Shared balance',
      text: ru ? 'Один счёт. Все модели.' : 'One balance. All models.',
      preview: <>
        <div>{ru ? 'Баланс' : 'Balance'}
          <strong>2 <span className="platform-counter"><span>0<br/>1<br/>2<br/>3<br/>4<br/>5</span></span>00 ₽</strong>
        </div>
        <span className="platform-symbol"><Plus/></span>
      </>,
    },
    {
      title: ru ? 'Контроль расходов' : 'Spending control',
      text: ru ? 'Прозрачная статистика.' : 'Clear usage statistics.',
      preview: <>
        <div>{ru ? 'Расходы' : 'Spending'}<strong>128 ₽</strong></div>
        <SpendingChart/>
      </>,
    },
  ];
  return <section id="platform" className="store-section platform-benefits" aria-labelledby="platform-title">
    <div className="platform-overview">
      <h2 id="platform-title">
        <span>{ru ? 'Без лимитов.' : 'No limits.'}</span>{' '}<span>{ru ? 'Без банов.' : 'No bans.'}</span>
        <br/>
        <span>{ru ? 'Один API.' : 'One API.'}</span>{' '}<span>{ru ? 'Много моделей.' : 'Many models.'}</span>
      </h2>
      <FloatingKey/>
    </div>
    <ul className="platform-features" ref={visibleMotion}>
      {benefits.map(({ preview, title, text }) => <li key={title}>
        <div className="platform-preview" aria-hidden="true">{preview}</div>
        <div><h3>{title}</h3><p>{text}</p></div>
      </li>)}
    </ul>
  </section>;
}

import { useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { usePreferences } from '../lib/preferences';
import { ChatGptIcon, ClaudeIcon, GeminiIcon } from './ModelIcons';
import './provider-benefits.css';

const providers = [
  { id: 'anthropic', name: 'Anthropic', model: 'Claude', benefit: 0.8875, Icon: ClaudeIcon },
  { id: 'openai', name: 'OpenAI', model: 'GPT', benefit: 0.925, Icon: ChatGptIcon },
  { id: 'google', name: 'Google', model: 'Gemini', benefit: 0.85, Icon: GeminiIcon },
];

export function ProviderBenefits() {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const [paused, setPaused] = useState(false);
  const formatPercent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 });
  const MotionIcon = paused ? Play : Pause;

  return <section className="store-section provider-benefits" id="benefits" aria-labelledby="provider-benefits-title">
    <div className="store-section-heading">
      <div>
        <h2 id="provider-benefits-title">
          {ru ? 'Больше возможностей.' : 'More possibilities.'}{' '}
          <span>{ru ? 'Меньше затрат.' : 'Lower costs.'}</span>
        </h2>
        <p>{ru ? 'Используйте передовые ИИ-модели по ценам значительно ниже официальных.' : 'Use leading AI models at prices well below official rates.'}</p>
      </div>
      <button
        type="button"
        className="gateway-motion provider-benefits-motion"
        aria-label={ru ? 'Приостановить анимацию логотипов' : 'Pause logo animation'}
        aria-pressed={paused}
        onClick={() => setPaused(value => !value)}
      >
        <MotionIcon size={14}/>
      </button>
    </div>
    <div className="provider-benefits-grid" data-paused={paused}>
      {providers.map(({ id, name, model, benefit, Icon }) => (
        <article className={`provider-benefit provider-benefit-${id}`} key={id}>
          <h3>{name}</h3>
          <div className="provider-model">
            <div className="provider-model-stage">
              <div className="provider-model-logo"><Icon size={34}/></div>
            </div>
            <span>{model}</span>
          </div>
          <p className="provider-benefit-rate">
            <span>{ru ? 'Выгода до' : 'Save up to'}</span>
            <strong>{formatPercent.format(benefit).replace(/\s(?=%)/u, '')}</strong>
          </p>
        </article>
      ))}
    </div>
  </section>;
}

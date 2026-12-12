import { useEffect, useRef, type CSSProperties } from 'react';
import { usePreferences } from '../lib/preferences';
import { ChatGptIcon, ClaudeIcon, GeminiIcon } from './ModelIcons';
import './provider-benefits.css';

const providers = [
  { id: 'anthropic', name: 'Anthropic', model: 'Claude', benefit: 0.89, Icon: ClaudeIcon },
  { id: 'openai', name: 'OpenAI', model: 'GPT', benefit: 0.93, Icon: ChatGptIcon },
  { id: 'google', name: 'Google', model: 'Gemini', benefit: 0.85, Icon: GeminiIcon },
];

function BenefitRate({ rate }: { rate: string }) {
  const characters = [...rate.slice(0, -1)];
  const separatorIndex = characters.findIndex(character => character === ',' || character === '.');
  const glyphStyle = (index: number) => {
    const separators = separatorIndex >= 0 && index > separatorIndex ? 1 : 0;
    return {
      '--glyph-offset': `calc(${index - separators} * var(--digit-width) + ${separators} * var(--separator-width))`,
      '--glyph-delay': `${index * -.83}s`,
    } as CSSProperties;
  };

  return <strong>
    <span className="benefit-rate-text">{rate}</span>
    <span className="benefit-rate-figure" aria-hidden="true">
      {characters.map((character, index) => <span key={index}
        className={`benefit-rate-glyph${index === separatorIndex ? ' benefit-rate-separator' : ''}`}
        style={glyphStyle(index)}>{character}</span>)}
      <span className="benefit-rate-percent" style={glyphStyle(characters.length)}>
        <span className="benefit-rate-percent-top"/>
        <span className="benefit-rate-percent-slash"/>
        <span className="benefit-rate-percent-bottom"/>
      </span>
    </span>
  </strong>;
}

export function ProviderBenefits() {
  const { locale } = usePreferences();
  const cards = useRef<HTMLDivElement>(null);
  const ru = locale === 'ru';
  const formatPercent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 });

  useEffect(() => {
    if (!cards.current || typeof IntersectionObserver === 'undefined') return;

    const visibleRatio = 0.6;
    const observer = new IntersectionObserver(entries => {
      for (const { target, intersectionRatio } of entries) {
        if (intersectionRatio < visibleRatio) continue;
        target.setAttribute('data-sweep-started', '');
        observer.unobserve(target);
      }
    }, { threshold: visibleRatio });

    cards.current.querySelectorAll('.provider-benefit-rate strong').forEach(number => observer.observe(number));
    return () => observer.disconnect();
  }, []);

  return <section className="store-section provider-benefits" id="benefits" aria-labelledby="provider-benefits-title">
    <div className="store-section-heading centered">
      <div>
        <h2 id="provider-benefits-title">
          {ru ? 'Больше возможностей.' : 'More possibilities.'}{' '}
          <span>{ru ? 'Меньше затрат.' : 'Lower costs.'}</span>
        </h2>
        <p>{ru ? 'Используйте передовые ИИ-модели по ценам значительно ниже официальных.' : 'Use leading AI models at prices well below official rates.'}</p>
      </div>
    </div>
    <div className="provider-benefits-grid" ref={cards}>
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
            <BenefitRate rate={formatPercent.format(benefit).replace(/\s(?=%)/u, '')}/>
          </p>
        </article>
      ))}
    </div>
  </section>;
}

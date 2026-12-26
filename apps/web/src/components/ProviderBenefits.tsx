import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { usePreferences } from '../lib/preferences';
import { money, type ModelRate } from '../lib/store';
import { ChatGptIcon, ClaudeIcon, GeminiIcon } from './ModelIcons';
import './provider-benefits.css';

const featuredModels = [
  { id: 'gpt-6.3-astra', name: 'GPT Astra 6.3', Icon: ChatGptIcon },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', Icon: ClaudeIcon },
  { id: 'gemini-4-neon', name: 'Gemini Neon 4', Icon: GeminiIcon },
];

export function ProviderBenefits({ models }: { models: ModelRate[] }) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  return <section className="store-section provider-benefits" id="benefits" aria-labelledby="provider-benefits-title">
    <div className="store-section-heading">
      <div>
        <h2 id="provider-benefits-title">{ru ? 'Сравните цены на модели' : 'Compare model prices'}</h2>
        <p>{ru ? 'Цены за 1 млн токенов без кэширования и надбавки за длинный контекст.' :
          'Prices per 1M tokens without caching or long-context surcharges.'}</p>
      </div>
      <Link to="/#calculator">{ru ? 'Рассчитать расход' : 'Estimate cost'}<ArrowUpRight size={16}/></Link>
    </div>
    <div className="provider-benefits-grid">
      {featuredModels.map(({ id, name, Icon }) => {
        const rate = models.find(m => m.model === id && m.available);
        return <Link to="/#models" className="provider-benefit" key={id}>
          <div className="provider-name">
            <Icon size={32}/>
            <div><h3>{name}</h3><code>{id}</code></div>
          </div>
          <div className="provider-price">
            {ru ? 'Вход' : 'Input'}
            <strong>{rate ? money(rate.inputPerMillion, locale, 'USD', 6) : '—'}</strong>
          </div>
          <div className="provider-price">
            {ru ? 'Выход' : 'Output'}
            <strong>{rate ? money(rate.outputPerMillion, locale, 'USD', 6) : '—'}</strong>
          </div>
          <ArrowUpRight size={19} aria-hidden="true"/>
        </Link>;
      })}
    </div>
  </section>;
}

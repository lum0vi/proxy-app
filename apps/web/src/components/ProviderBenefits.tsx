import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { usePreferences } from '../lib/preferences';
import { money, type ModelRate } from '../lib/store';
import { modelFamily } from '../lib/credential-models';
import { ChatGptIcon, ClaudeIcon, GeminiIcon } from './ModelIcons';
import './provider-benefits.css';

const providers = [
  { model: 'GPT', Icon: ChatGptIcon }, { model: 'Claude', Icon: ClaudeIcon }, { model: 'Gemini', Icon: GeminiIcon },
];

export function ProviderBenefits({ models }: { models: ModelRate[] }) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  return <section className="store-section provider-benefits" id="benefits" aria-labelledby="provider-benefits-title">
    <div className="store-section-heading">
      <div>
        <h2 id="provider-benefits-title">{ru ? 'Сравните цены на модели' : 'Compare model prices'}</h2>
        <p>{ru ? 'Базовые ставки за 1 млн входных токенов без кэша. Ответ и длинный контекст считаются отдельно.' :
          'Base rates for 1M uncached input tokens. Output and long context are priced separately.'}</p>
      </div>
      <Link to="/#calculator">{ru ? 'Рассчитать расход' : 'Estimate cost'}<ArrowUpRight size={16}/></Link>
    </div>
    <div className="provider-benefits-grid">
      {providers.map(({ model, Icon }) => {
        const lowest = models.filter(m => m.available && modelFamily(m.model, m.protocol) === model && Number(m.inputPerMillion) > 0)
          .sort((a,b) => Number(a.inputPerMillion) - Number(b.inputPerMillion))[0];
        return <Link to="/#models" className="provider-benefit" key={model}>
          <div><Icon size={28}/><h3>{model}</h3><ArrowUpRight size={18}/></div>
          <strong>{lowest ? (ru ? 'от ' : 'from ') + money(lowest.inputPerMillion, locale, 'USD', 6) : '—'}</strong>
          <code>{lowest?.model ?? (ru ? 'Нет текущей ставки' : 'No current rate')}</code>
        </Link>;
      })}
    </div>
  </section>;
}

import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { usePreferences } from '../lib/preferences';
import { money, type ModelRate } from '../lib/store';
import { savings, familyUrl, featured, modelName } from '../lib/model-pricing';
import { FamilyMark } from './FamilyMark';
import { capabilityTilt } from './capabilityTilt';
import './provider-benefits.css';

export function ProviderBenefits({ models }: { models: ModelRate[] }) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const columns = [
    { field: 'inputPerMillion', label: ru ? 'Входные токены' : 'Input tokens' },
    { field: 'outputPerMillion', label: ru ? 'Выходные токены' : 'Output tokens' },
  ] as const;
  return <section className="store-section provider-benefits" id="benefits" aria-labelledby="provider-benefits-title">
    <div className="store-section-heading centered"><div>
      <h2 id="provider-benefits-title">{ru ? 'Те же модели. Меньше расходов.' : 'Same models. Lower costs.'}</h2>
      <p>{ru ? 'Сравните тарифы популярных нейросетей и выберите подходящую модель.' :
        'Compare pricing for popular AI models and find the right fit.'}</p>
    </div></div>
    <div className="provider-benefits-grid">
      {featured.map(({ name, maker, featuredId: id, official }) => {
        const rate = models.find(m => m.model === id && m.available);
        const saving = rate ? savings(rate, official) : 0;
        return <Link ref={capabilityTilt} to={familyUrl(name)} className="provider-benefit spotlight" data-family={name} key={id}>
          <div className="provider-heading">
            <FamilyMark family={name}/>
            <div className="provider-name"><h3>{name}</h3><span>{maker}</span></div>
            <b className="provider-example">{modelName(id)}</b>
            {saving > 0 && <span className="rate-badge">{ru ? 'Экономия' : 'Save'} {saving}%</span>}
          </div>
          <div className="provider-prices">
            {columns.map(({ field, label }) => {
              const original = official[field];
              const ratio = rate ? Number(rate[field]) / original : 0;
              return <div key={field}>
                <span>{label}</span>
                <div className="provider-amount">
                  <strong>{rate ? money(rate[field], locale, 'USD', 8) : '—'}</strong>
                  {rate && ratio < 1 && <s>{money(original, locale)}</s>}
                  {rate && ratio >= 1 && <span>{money(original, locale)}</span>}
                </div>
                {rate && <>
                  <div className="provider-meter" aria-hidden="true"><i style={{width: Math.min(1, ratio) * 100 + '%'}}/></div>
                  <div className="provider-legend"><span>KsApi</span><span>{ru ? 'Официальный API' : 'Official API'}</span></div>
                </>}
              </div>;
            })}
          </div>
          <div className="provider-bottom">
            <span>{ru ? 'За 1 млн токенов' : 'Per 1M tokens'}</span>
            <b>{ru ? 'Все модели ' + name : 'All ' + name + ' models'} <ArrowUpRight size={17}/></b>
          </div>
        </Link>;
      })}
      <div className="provider-sources">
        <span>{ru ? 'Базовые тарифы без кэша и длинного контекста на 27.12.2026' : 'Standard uncached rates for short prompts as of Dec 27, 2026'}</span>
        {featured.map(({ maker, official }) => <a key={maker} href={official.url} target="_blank" rel="noopener noreferrer">{maker}<ArrowUpRight size={13}/></a>)}
      </div>
      <Link to="/models" className="button ghost provider-catalog">{ru ? 'Полный каталог моделей' : 'Full model catalog'}<ArrowRight size={17}/></Link>
    </div>
  </section>;
}

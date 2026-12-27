import { useMemo, useState } from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { catalogGroups, catalogPrice, familyLabel, filterGroups } from '../lib/model-pricing';
import { usePreferences } from '../lib/preferences';
import type { PriceRates, Product } from '../lib/store';
import { CurrencySwitch, ModelGroups, ModelSearch } from './ModelRates';

export function ModelCatalog({ products, exchange }: { products: Product[]; exchange: PriceRates | null }) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('');
  const [rubles, setRubles] = useState(false);
  const fx = Number(exchange?.usdToRub);
  const useRub = rubles && fx > 0;
  const price = catalogPrice(locale, useRub ? fx : 0);
  const product = products.find(p => p.models.length + p.unpricedModels.length > 0);
  const families = useMemo(() => catalogGroups(product), [product]);
  const active = families.some(g => g.name === family) ? family : '';
  const groups = filterGroups(families, active, query);
  return <div className="model-finder" data-family="all">
    <ModelSearch value={query} onChange={setQuery}/>
    <div className="finder-filters" role="group" aria-label={ru ? 'Семейство моделей' : 'Model family'}>
      <button type="button" aria-pressed={!active} onClick={() => setFamily('')}>{ru ? 'Все модели' : 'All models'}</button>
      {families.map(({ name }) => <button type="button" key={name} aria-pressed={name === active}
        onClick={() => setFamily(name)}>{familyLabel(name, ru)}</button>)}
    </div>
    <div className="finder-info">
      <span>{ru ? 'Стоимость за 1 млн токенов' : 'Price per 1M tokens'}
        {useRub && (ru ? ' · Списание в USD' : ' · Charged in USD')}</span>
      <CurrencySwitch useRub={useRub} enabled={fx > 0} onChange={setRubles}/>
    </div>
    {groups.length > 0 ? <ModelGroups groups={groups} table price={price}/>
      : <p className="store-muted" role="status">{!product ? (ru ? 'Тарифы пока не опубликованы.' : 'No rates published yet.')
        : (ru ? 'По вашему запросу моделей не найдено.' : 'No matching models.')}</p>}
    <Link className="button ghost provider-catalog" to="/models">{ru ? 'Открыть полный каталог' : 'Open full catalog'}<ArrowRight size={17}/></Link>
    <Link className="finder-docs" to="/docs#api">{ru ? 'Описание API' : 'API reference'}<ArrowUpRight size={15}/></Link>
  </div>;
}

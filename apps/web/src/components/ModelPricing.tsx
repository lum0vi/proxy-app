import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight, ChevronRight, LayoutGrid, List } from 'lucide-react';
import { api } from '../lib/api';
import { usePreferences } from '../lib/preferences';
import { useRemote } from '../lib/useRemote';
import { available, catalogGroups, catalogPrice, families, familyLabel, familyUrl, filterGroups } from '../lib/model-pricing';
import { money, type PriceRates, type StoreCatalog } from '../lib/store';
import { FamilyMark } from './FamilyMark';
import { ModelGroups, ModelSearch, CurrencySwitch } from './ModelRates';

export default function ModelPricing() {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const { family } = useParams();
  const current = families.find(f => f.name.toLowerCase() === family);
  const catalog = useRemote(() => api<StoreCatalog>('/api/products'));
  const exchange = useRemote(() => api<{ rates: PriceRates | null }>('/api/price-rates'));
  const [table, setTable] = useState(false);
  const [rubles, setRubles] = useState(false);
  const [query, setQuery] = useState('');
  const fx = Number(exchange.data?.rates?.usdToRub);
  const useRub = rubles && fx > 0;
  const price = catalogPrice(locale, useRub ? fx : 0);
  const products = catalog.data?.products;
  const product = products?.find(p => p.id === catalog.data?.purchaseProductId) ?? products?.find(p => p.models.length);
  const catalogFamilies = useMemo(() => catalogGroups(product), [product]);
  const groups = filterGroups(catalogFamilies, current?.name ?? '', query);
  const hasAvailable = catalogFamilies.some(g => (!current || g.name === current.name) && g.items.some(available));
  const all = ru ? 'Все модели' : 'All models';
  const title = current ? familyLabel(current.name, ru) : all;
  return <main className="model-pricing shell-width" data-family={current?.name ?? 'all'}>
    <nav className="tariff-crumbs" aria-label={ru ? 'Навигация' : 'Breadcrumbs'}>
      <Link to="/">{ru ? 'Главная' : 'Home'}</Link><ChevronRight size={14}/>
      {current && <><Link to="/models">{ru ? 'Модели' : 'Models'}</Link><ChevronRight size={14}/></>}
      <span>{title}</span>
    </nav>
    <div className="tariff-hero">
      <FamilyMark family={current?.name}/>
      <div><h1>{title}</h1><span>{current?.maker ?? 'KsApi'}</span></div>
      {hasAvailable && <span className="rate-badge">{ru ? 'Доступно через API' : 'Available via API'}</span>}
    </div>
    <p>{current ? current[locale] : ru ? 'Сравните стоимость запросов и выберите модель для своего проекта.' : 'Compare request costs and choose a model for your project.'}</p>
    <nav className="tariff-families" aria-label={ru ? 'Семейства моделей' : 'Model families'}>
      <Link to="/models" aria-current={!current ? 'page' : undefined} onClick={() => setQuery('')}>{all}</Link>
      {families.map(f => <Link key={f.name} to={familyUrl(f.name)} aria-current={f === current ? 'page' : undefined}
        onClick={() => setQuery('')}>{familyLabel(f.name, ru)}</Link>)}
    </nav>
    <div className="tariff-toolbar">
      <h2>{ru ? 'Модели и тарифы' : 'Models and pricing'}</h2>
      <div className="tariff-switch">
        <button type="button" aria-label={ru ? 'Карточки' : 'Cards'} aria-pressed={!table} onClick={() => setTable(false)}><LayoutGrid size={18}/></button>
        <button type="button" aria-label={ru ? 'Таблица' : 'Table'} aria-pressed={table} onClick={() => setTable(true)}><List size={19}/></button>
      </div>
      <ModelSearch value={query} onChange={setQuery}/>
      <CurrencySwitch useRub={useRub} onChange={setRubles} enabled={fx > 0}/>
    </div>
    {useRub && <p>{ru ? 'Справочный курс' : 'Reference rate'} · 1 USD = {money(fx, locale, 'RUB', 8)}. {ru ? 'Списание в USD.' : 'Charged in USD.'}</p>}
    {!exchange.loading && !(fx > 0) && <p>{ru ? 'Курс рубля временно недоступен.' : 'RUB conversion is currently unavailable.'}</p>}
    {catalog.loading ? <p role="status">{ru ? 'Загружаем тарифы…' : 'Loading prices…'}</p>
      : catalog.error ? <p role="alert">{ru ? 'Не удалось загрузить тарифы. ' : 'Could not load rates. '}
        <button className="button ghost small" onClick={() => void catalog.reload()}>{ru ? 'Повторить' : 'Retry'}</button></p>
      : groups.length ? <ModelGroups key={family ?? 'all'} groups={groups} price={price} table={table} standaloneFamily={!!current}/>
      : <p role="status">{query ? (ru ? 'Таких моделей не найдено.' : 'No matching models.') : (ru ? 'Тарифы пока не опубликованы.' : 'No rates have been published yet.')}</p>}
    <aside className="tariff-help">
      <h2>{ru ? 'Как рассчитывается стоимость' : 'How pricing works'}</h2>
      <p>{ru ? 'Входные токены включают текст запроса, инструкции и историю диалога. Выходные токены — это ответ модели. Тариф указан за миллион токенов, а списание зависит от фактического объёма запроса и ответа. Например, для 1 000 входных токенов разделите ставку на вход на 1 000. Стоимость ответа посчитайте отдельно.' :
        'Input includes your prompt, instructions and conversation history. Output is the model’s reply. Token rates are per million. For 1,000 input tokens, divide the input rate by 1,000 and add the output cost separately.'}</p>
      <p>{ru ? 'Повторяющиеся части запроса могут обрабатываться из кэша. Ставки на чтение и запись, пороги длинного контекста и надбавки в часы пик указаны в подробностях модели. Генерация изображений оплачивается за каждое изображение, видео — за секунду. Для всех моделей используется единый баланс API-ключа в USD.' :
        'Cached tokens may have a separate rate. Open model details for cache pricing, long-context thresholds and peak multipliers. Images are billed per image and videos per second. Models share one API key balance in USD.'}</p>
      <Link to="/#calculator">{ru ? 'Рассчитать расход' : 'Estimate cost'}<ArrowRight size={16}/></Link>
      <h2>{ru ? 'Как подключить модель' : 'How to connect a model'}</h2>
      <p>{ru ? 'Откройте подробности модели и скопируйте её идентификатор. В запросе используйте его без изменений, включая дефисы и номер версии. Нажмите «Подключить», чтобы открыть пример с нужной моделью. В инструкции выберите приложение и операционную систему. Если у вас уже есть ключ, проверьте доступные для него модели в разделе «Мои ключи».' :
        'Open model details and copy its exact ID, including hyphens and version numbers. Select Connect for a working example, then choose your client and operating system. If you have a key, check its available models under My keys.'}</p>
      <Link to="/setup">{ru ? 'Инструкции для ПК' : 'Desktop guides'}<ArrowRight size={16}/></Link>
    </aside>
  </main>;
}

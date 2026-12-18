import { ArrowRight, Calculator } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { usePreferences } from '../lib/preferences';
import { money, type PriceRates, type Product } from '../lib/store';
import { defaultModel } from '../lib/setup';
import { modelFamily as family } from '../lib/credential-models';

interface Estimate {
  cost: string;
  requestsPerKey: string | null;
  longContextApplied: boolean;
  peakApplied: boolean;
}

const examples = [
  { label: ['Короткий вопрос', 'Quick question'], input: 1500, cached: 0, output: 400 },
  { label: ['Правка кода', 'Code edit'], input: 12000, cached: 4000, output: 1500 },
  { label: ['Большой контекст', 'Long context'], input: 300000, cached: 120000, output: 3000 },
];

export function UsageEstimator({ product, balanceUsd, exchange }: { product: Product; balanceUsd: string; exchange: PriceRates | null }) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const panel = useRef<HTMLDivElement>(null);
  const [nearby, setNearby] = useState(false);
  useEffect(() => {
    if (!panel.current || typeof IntersectionObserver === 'undefined') {
      setNearby(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setNearby(true);
        observer.disconnect();
      }
    }, { rootMargin: '800px 0px' });
    observer.observe(panel.current);
    return () => observer.disconnect();
  }, []);
  const [selectedModel, setSelectedModel] = useState('');
  const [tokens, setTokens] = useState({ input: '12000', cached: '4000', output: '1500', write5m: '0', write1h: '0' });
  const [requestedImages, setImageCount] = useState('1');
  const [videoDuration, setVideoDuration] = useState('');
  const [quote, setQuote] = useState<{ url: string; value?: Estimate }>({ url: '' });
  const [attempt, setAttempt] = useState(0);
  const models = product?.models ?? [];
  const model = models.find(({ model }) => model === selectedModel) ?? models.find(({ model }) => model === defaultModel) ?? models[0];
  const images = model?.protocol === 'IMAGES';
  const videos = model?.protocol === 'VIDEOS';
  const allowedImages = model?.mediaOptions?.n;
  const imageCount = allowedImages && !allowedImages.includes(Number(requestedImages)) ? String(allowedImages[0]) : requestedImages;
  const durations = model?.mediaOptions?.seconds?.filter((value): value is number => typeof value === 'number') ?? [];
  const videoSeconds = durations.includes(Number(videoDuration)) ? videoDuration : String(durations[0] ?? '');
  const anthropic = model?.protocol === 'ANTHROPIC';
  const write5m = anthropic ? tokens.write5m : '0';
  const write1h = anthropic ? tokens.write1h : '0';
  const input = Number(tokens.input), cached = Number(tokens.cached), output = Number(tokens.output);
  const valid = videos ? durations.includes(Number(videoSeconds)) : images ? /^([1-9]|10)$/.test(imageCount) : [tokens.input, tokens.cached, tokens.output, write5m, write1h].every((value) => /^\d+$/.test(value))
    && input + output > 0 && input <= 1_100_000 && cached + Number(write5m) + Number(write1h) <= input && output <= 128_000;
  const query = new URLSearchParams(videos ? { model: model.model, inputTokens: '0', outputTokens: '0', videoSeconds } : images ? { model: model.model, inputTokens: '0', outputTokens: '0', imageCount }
    : { model: model?.model ?? '', inputTokens: tokens.input, cachedInputTokens: tokens.cached, outputTokens: tokens.output, cacheWrite5mTokens: write5m, cacheWrite1hTokens: write1h });
  query.set('balanceUsd', balanceUsd);
  const url = valid && model && product ? `/api/products/${product.id}/estimate?${query}` : '';

  useEffect(() => {
    if (!nearby || !url) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api<Estimate>(url, { signal: controller.signal })
        .then((value) => { if (!controller.signal.aborted) setQuote({ url, value }); })
        .catch(() => { if (!controller.signal.aborted) setQuote({ url }); });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [nearby, url, attempt]);

  const result = quote.url === url ? quote.value : undefined;
  const inputs: [keyof typeof tokens, string, number, number][] = [
    ['input', ru ? 'Вход, токены' : 'Input tokens', 0, 1_100_000],
    ['cached', ru ? 'Из них из кэша' : 'Cached input tokens', 0, input || 0],
    ['output', ru ? 'Ответ, токены' : 'Output tokens', 0, 128_000],
  ];
  if (anthropic) inputs.push(['write5m', ru ? 'Запись в кэш, 5 мин' : 'Cache writes, 5 min', 0, input],
    ['write1h', ru ? 'Запись в кэш, 1 ч' : 'Cache writes, 1 h', 0, input]);
  const families = [...new Set(models.map((item) => family(item.model, item.protocol)))];
  return <div ref={panel} className="estimate-panel">
    <div className="estimate-form">
      <div className="estimate-selects">
        <label className="field"><span>{ru ? 'Баланс ключа' : 'Key balance'}</span><Link className="button ghost" to="/#pricing">{money(balanceUsd, locale)}</Link></label>
        <label className="field"><span>{ru ? 'Модель' : 'Model'}</span><select value={model?.model ?? ''} disabled={!model} onChange={(event) => setSelectedModel(event.target.value)}>
          {!model && <option value="">{ru ? 'Тарифы пока не заданы' : 'Rates are unavailable'}</option>}
          {families.map((name) => <optgroup key={name} label={name}>{models.filter((item) => family(item.model, item.protocol) === name).map((item) => <option key={item.model}>{item.model}</option>)}</optgroup>)}
        </select></label>
      </div>
      {videos ? <label className="field estimate-presets"><span>{ru ? 'Длительность видео, секунд' : 'Video duration, seconds'}</span><select value={videoSeconds} onChange={event => setVideoDuration(event.target.value)}>{durations.map(value => <option key={value}>{value}</option>)}</select></label>
      : images ? <label className="field estimate-presets"><span>{ru ? 'Изображений за запрос' : 'Images per request'}</span>{allowedImages
        ? <select value={imageCount} onChange={event => setImageCount(event.target.value)}>{allowedImages.map(n => <option key={String(n)}>{String(n)}</option>)}</select>
        : <input type="number" min={1} max={10} value={imageCount} onChange={(event) => setImageCount(event.target.value)}/>}</label> : <>
      <div className="estimate-presets" aria-label={ru ? 'Примеры запросов' : 'Request examples'}>
        {examples.map((preset) => <button type="button" key={preset.input}
          aria-pressed={input === preset.input && cached === preset.cached && output === preset.output}
          onClick={() => setTokens({ input: String(preset.input), cached: String(preset.cached), output: String(preset.output), write5m: '0', write1h: '0' })}>{preset.label[ru ? 0 : 1]}</button>)}
      </div>
      <div className="estimate-tokens">
        {inputs.map(([key, label, min, max]) => <label key={key} className="field"><span>{label}</span><input type="number" inputMode="numeric" min={min} max={max} step={1} value={tokens[key]}
          onChange={(event) => setTokens({ ...tokens, [key]: event.target.value })}/></label>)}
      </div>
      {!valid && <p role="status" className="estimator-message">{ru ? 'Укажите целые числа в допустимом диапазоне. Кэш входит в общий объём входа.' : 'Enter whole numbers in range. Cached tokens are a subset of input tokens.'}</p>}
      <p className="estimate-note">{ru ? 'Во вход входят инструкции, история диалога, чтение и запись кэша. Фактические списания видны в разделе «Расход». На одну задачу агент может отправить несколько запросов.' : 'Total input includes instructions, conversation history, and cache reads and writes. See actual charges in Usage. An agent can make several requests per task.'}</p>
      </>}
    </div>
    <div className="estimate-result">
      <span className="estimate-icon"><Calculator size={22}/></span>
      <div aria-live="polite">
        <span>{ru ? 'Примерно запросов на этот баланс' : 'Estimated requests for this balance'}</span>
        <strong>{result?.requestsPerKey != null ? new Intl.NumberFormat(locale).format(BigInt(result.requestsPerKey)) : '—'}</strong>
        <p>{ru ? 'Стоимость запроса' : 'Cost per request'} {result && exchange ? `≈ ${money(Number(result.cost) * Number(exchange.usdToRub), locale, 'RUB', 8)}` : '—'}</p>
        {result && <p>{ru ? 'Расход с баланса' : 'Key credit used'} · {money(result.cost, locale, 'USD', 8)}</p>}
        {result?.longContextApplied && <p>{ru ? 'Учтена ставка для длинного контекста' : 'Long-context rate applied'}</p>}
        {result?.peakApplied && <p>{ru ? 'Применена ставка часов пик' : 'Peak-hour rate applied'}</p>}
        {url && quote.url === url && !result && <button type="button" className="text-button" onClick={() => { setQuote({ url: '' }); setAttempt(attempt + 1); }}>{ru ? 'Повторить расчёт' : 'Retry estimate'}</button>}
      </div>
      {product.inventory > 0 && <Link className="button small" to={`/dashboard/buy?balanceUsd=${balanceUsd}`}>{ru ? 'Купить ключ' : 'Buy key'} <ArrowRight size={16}/></Link>}
    </div>
  </div>;
}

export function ModelCatalog({ products, exchange }: { products: Product[]; exchange: PriceRates | null }) {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const [currency, setCurrency] = useState<'USD' | 'RUB'>('RUB');
  const displayCurrency = exchange ? currency : 'USD';
  const ratePrice = (value: string) => money(Number(value) * (displayCurrency === 'RUB' ? Number(exchange!.usdToRub) : 1), locale, displayCurrency, 8);
  const [selectedFamily, setSelectedFamily] = useState('');
  const product = products.find(({ models, unpricedModels }) => models.length + unpricedModels.length > 0);
  if (!product) return <p className="store-muted">{ru ? 'Тарифы моделей пока не опубликованы.' : 'Model rates have not been published yet.'}</p>;
  const families = [...new Set<string>([...product.models, ...product.unpricedModels].map((rate) => family(rate.model, rate.protocol)))];
  const visible = (rate: { model: string; protocol: string }) => !families.includes(selectedFamily) || family(rate.model, rate.protocol) === selectedFamily;
  const rates = product.models.filter(visible);
  return <div className="model-catalog">
      <div className="model-catalog-head">
        <label className="field"><span>{ru ? 'Семейство' : 'Family'}</span><select value={families.includes(selectedFamily) ? selectedFamily : ''} onChange={(event) => setSelectedFamily(event.target.value)}>
          <option value="">{ru ? 'Все семейства' : 'All families'}</option>{families.map((name) => <option key={name}>{name}</option>)}
        </select></label>
      </div>
      {exchange && <div className="catalog-currency"><div className="segmented" aria-label={ru ? 'Валюта ставок' : 'Rate currency'}>
        {(['USD', 'RUB'] as const).map(value => <button type="button" key={value} disabled={value === 'RUB' && !exchange} aria-pressed={displayCurrency === value} className={displayCurrency === value ? 'active' : ''} onClick={() => setCurrency(value)}>{value === 'RUB' ? '₽' : 'USD'}</button>)}
      </div>
      {displayCurrency === 'RUB' && <p className="catalog-currency-note">{ru ? 'Справочный эквивалент по текущему курсу. Списание с баланса — в USD.' : 'Indicative equivalent at the current exchange rate. Usage is charged in USD.'}</p>}</div>}
      <div className="table-scroll"><table>
        <caption>{ru ? 'Ставки моделей' : 'Model rates'}</caption>
        <thead><tr>{[ru ? 'Модель' : 'Model', ru ? 'Вход (млн. токенов)' : 'Input (1M tokens)', ru ? 'Кэш (млн. токенов)' : 'Cache (1M tokens)', ru ? 'Ответ (млн. токенов)' : 'Output (1M tokens)', ru ? 'Изображения / видео' : 'Images / video', ru ? 'Доступ' : 'Access'].map((label) => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{rates.map((rate) => <tr key={rate.model}>
          <td><code>{rate.model}</code>{rate.responsesOnly && <small className="catalog-status">Responses API</small>}{Object.keys(rate.mediaOptions ?? {}).length > 0 && <small className="catalog-status">{Object.entries(rate.mediaOptions).map(([key, values]) => `${key}: ${values.join(", ")}`).join(" · ")}</small>}{rate.longContextThreshold && <small className="catalog-status">{Number(rate.longContextMultiplier)}×{rate.longOutputMultiplier && Number(rate.longOutputMultiplier) !== Number(rate.longContextMultiplier)
            ? (ru ? ' вход, ' : ' input, ') + Number(rate.longOutputMultiplier) + (ru ? '× ответ' : '× output') : ''} &gt; {new Intl.NumberFormat(locale).format(rate.longContextThreshold)}</small>}{Number(rate.peakMultiplier) > 1 && <small className="catalog-status">{Number(rate.peakMultiplier)}× {ru ? 'в часы пик' : 'at peak times'}</small>}</td>
          {[rate.inputPerMillion, rate.cachedInputPerMillion, rate.outputPerMillion].map((value, index) => <td key={index}>{['IMAGES', 'VIDEOS'].includes(rate.protocol) ? '—' : ratePrice(value)}</td>)}
          <td>{Number(rate.perSecond) > 0 ? `${ratePrice(rate.perSecond)} / ${ru ? 'с' : 's'}` : Number(rate.perRequest) > 0 ? `${ratePrice(rate.perRequest)} / ${ru ? 'изобр.' : 'image'}` : '—'}</td>
          <td><span className={`catalog-status${rate.available ? ' available' : ''}`}>{rate.available ? (ru ? 'Доступна' : 'Available') : (ru ? 'Недоступна' : 'Unavailable')}</span></td>
        </tr>)}{product.unpricedModels.filter(visible).map((rate) => <tr key={rate.model}>
          <td><code>{rate.model}</code></td><td colSpan={4}>—</td><td><span className="catalog-status">{ru ? 'Ставка не задана' : 'Rate pending'}</span></td>
        </tr>)}</tbody>
      </table></div>
  </div>;
}

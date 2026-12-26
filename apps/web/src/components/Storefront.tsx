import { memo, useMemo, useState } from 'react';
import { BalanceSliders } from './BalanceSliders';
import { rubPrice } from '../lib/balance';
import { ArrowRight, BarChart3, ChevronDown, Clock3, KeyRound, Route, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePreferences } from '../lib/preferences';
import { concurrentRequestSummary, money, type PriceRates, type StoreCatalog } from '../lib/store';
import { useRemote } from '../lib/useRemote';
import { ModelCatalog, UsageEstimator } from './UsageEstimator';
import { Capabilities } from './Capabilities';
import { SupportSection } from './Support';
import { GettingStarted } from './GettingStarted';
import { ApiGatewayVisual } from './ApiGatewayVisual';
import { FlowLines } from './FlowLines';
import { visibleMotion } from '../lib/visibleMotion';
import { ProviderBenefits } from './ProviderBenefits';
import { PurchaseGuideLinks } from './PurchaseGuideLinks';

const RatesTable = memo(ModelCatalog);

const faq = [
  ['Что я получу после оплаты?', 'Персональный API-ключ с балансом на сумму покупки. Один баланс используется для всех доступных моделей.', 'What do I get after payment?', 'A personal API key with a balance equal to the purchase price. All available models use that balance.'],
  ['Как считается расход?', 'У каждой модели свои ставки за входные токены, кэш и ответ. При включённом тарифе для длинного контекста он тоже учитывается. В кабинете видны списания по запросам.', 'How is usage calculated?', 'Each model has its own rates for input, cached input, and output. A long-context rate applies when configured. The dashboard shows charges by request.'],
  ['Что значит «запросы одновременно»?', 'Пока модель отвечает, запрос занимает место на ключе. Небольшие запросы могут подождать в очереди. Если очередь заполнена или время ожидания вышло, вернётся ошибка 429. Повторите запрос чуть позже.', 'What does “requests at once” mean?', 'A model request counts as active until it finishes. Small requests can wait in a queue. When it fills or the wait expires, you may get a 429. Try again later.'],
  ['Что делать, если баланс закончится?', 'Откройте «Расход» в кабинете и пополните нужный ключ. После оплаты можно продолжить работу с тем же ключом и настройками.', 'What happens when my balance runs out?', 'Open Usage in your dashboard and top up your key. Once the payment is credited, you can keep using the same key and settings.'],
  ['Где посмотреть модели моего ключа?', 'Откройте «API-ключи → Подключить» в кабинете или вызовите GET /v1/models с вашим ключом.', 'Where can I see models for my key?', 'Open API Keys → Connect in your dashboard or call GET /v1/models with your key.'],
] as const;

export function Storefront() {
  const { user } = useAuth();
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const catalog = useRemote(() => api<StoreCatalog>('/api/products'));
  const exchange = useRemote(() => api<{ rates: PriceRates | null }>('/api/price-rates'));
  const products = catalog.data?.products ?? [];
  const rates = exchange.data?.rates ?? null;
  const product = products.find(item => item.id === catalog.data?.purchaseProductId);
  const rateProducts = useMemo(() => product ? [product] : products, [product, products]);
  const available = Boolean(product && product.inventory > 0);
  const [chosen, setChosen] = useState<string>();
  const limits = catalog.data?.balancePurchase;
  const usd = chosen ?? limits?.default ?? '';
  const copy = ru
    ? { headline: 'Один API-ключ', accent: 'для нейросетей', description: 'Работайте с GPT, Claude и Gemini в AI Chat, Codex или своём приложении. Пополняйте ключ в рублях и платите только за использование.', choose: 'Купить API-ключ', setup: 'Как начать', keyPrice: 'Баланс API-ключа', packages: 'Выберите баланс в долларах или стоимость в рублях. Суммы пересчитываются автоматически.', calculation: 'Сколько стоит запрос?', calcNote: 'Сравните модели на своём контексте и оцените расход баланса.', models: 'Модели и ставки', rates: 'Розничные цены в USD за 1 млн токенов или за изображение. Доступность обновляется автоматически.' }
    : { headline: 'One API key', accent: 'for AI models', description: 'Use GPT, Claude and Gemini in AI Chat, Codex or your own app. Top up in rubles and pay as you go.', choose: 'Buy an API key', setup: 'Get started', keyPrice: 'API key balance', packages: 'Choose your balance in USD or the price in rubles. Both amounts update together.', calculation: 'What does a request cost?', calcNote: 'Compare models with your own context and estimate your usage.', models: 'Models and rates', rates: 'Retail rates in USD per million tokens or per image. Model availability updates automatically.' };
  return <main className="storefront" id="main">
    <section className="store-hero" ref={visibleMotion}>
      <FlowLines/>
      <div className="shell-width store-hero-layout">
        <div className="store-hero-copy">
          <div className="store-protocol"><i className={available ? 'ready' : ''}/>{catalog.loading ? (ru ? 'Проверяем доступ' : 'Checking availability') : available ? (ru ? 'Ключи доступны' : 'Keys available') : (ru ? 'Покупка пока недоступна' : 'Purchases unavailable')}</div>
          <h1>{copy.headline}{' '}<span>{copy.accent}</span></h1>
          <p>{copy.description}</p>
          <div className="store-actions">
            <Link className="button large" to="/#pricing">{copy.choose}<ArrowRight size={24} aria-hidden="true"/></Link>
            <Link className="button large ghost" to="/#how"><Route size={18}/>{copy.setup}</Link>
          </div>
          <div className="store-hero-benefits"><span><KeyRound size={16}/>{ru ? 'Разовая оплата' : 'One-time purchase'}</span><span><BarChart3 size={16}/>{ru ? 'Учёт по запросам' : 'Per-request usage'}</span></div>
        </div>
        <ApiGatewayVisual/>
      </div>
    </section>

    <div className="shell-width store-content">
      <GettingStarted/>
      <ProviderBenefits models={product?.models ?? []}/>
      <Capabilities/>

      <section className="store-section" id="pricing">
        <div className="store-section-heading"><div><h2>{copy.keyPrice}</h2><p>{copy.packages}</p></div><Link to="/dashboard/usage">{ru ? 'Пополнить ключ' : 'Top up key'} <ArrowRight size={15}/></Link></div>
        {catalog.loading ? <p role="status" className="store-muted">{ru ? 'Загружаем цены…' : 'Loading prices…'}</p> : catalog.error
          ? <div className="store-notice" role="status"><span>{ru ? 'Не удалось загрузить цены.' : 'Could not load prices.'}</span><button type="button" className="button small ghost" onClick={() => void catalog.reload()}>{ru ? 'Повторить' : 'Retry'}</button></div>
          : product && limits ? <div className="balance-panel">
            <BalanceSliders limits={limits} usd={usd} rate={rates?.usdToRub} onChange={setChosen}/>
            <aside className="balance-receipt">
              <span>{ru ? 'К оплате' : 'Total to pay'}</span>
              <strong aria-live="polite">{rates ? money(rubPrice(usd, rates.usdToRub), locale, 'RUB') : '—'}</strong>
              <div><span>{ru ? 'На баланс ключа' : 'Key credit'}</span><b>{money(usd, locale)}</b></div>
              {rates ? <small>1 USD = {money(rates.usdToRub, locale, 'RUB', 8)}</small>
                : <small role="status">{exchange.loading ? (ru ? 'Загрузка…' : 'Loading…') : (ru ? 'Курс временно недоступен' : 'Exchange rate unavailable')}</small>}
              {available ? <Link className="button wide" to={"/dashboard/buy?balanceUsd=" + usd}>{copy.choose}<ArrowRight size={18}/></Link>
                : <button type="button" className="button wide" disabled>{ru ? 'Нет свободных ключей' : 'Sold out'}</button>}
            </aside>
            <div className="balance-features"><span><Clock3 size={16}/>{ru ? 'Без срока действия' : 'No expiry'}</span><span><Zap size={16}/>{concurrentRequestSummary(product.concurrencyLimit, locale)}</span></div>
          </div> : <p className="store-muted">{ru ? 'Продажи пока недоступны.' : 'Sales are unavailable.'}</p>}
      </section>

      <section className="store-section" id="calculator">
        <div className="store-section-heading"><div><h2>{copy.calculation}</h2><p>{copy.calcNote}</p></div></div>
        {product && <UsageEstimator product={product} balanceUsd={usd} exchange={rates}/>}
      </section>

      <section className="store-section" id="models">
        <div className="store-section-heading centered"><div><h2>{copy.models}</h2><p>{copy.rates}</p></div><Link to="/docs#api">{ru ? 'Описание API' : 'API reference'} <ArrowRight size={15}/></Link></div>
        {catalog.data && <RatesTable products={rateProducts} exchange={rates}/>}
      </section>

      <PurchaseGuideLinks/>
      <section className="store-section store-faq" id="faq">
        <div className="store-section-heading"><h2>{ru ? 'Частые вопросы' : 'Frequently asked questions'}</h2></div>
        <div>{faq.map(([questionRu, answerRu, questionEn, answerEn]) => <details key={questionEn}>
          <summary>{ru ? questionRu : questionEn}<ChevronDown size={18}/></summary><p>{ru ? answerRu : answerEn}</p>
        </details>)}
        <Link to={user ? '/dashboard' : '/register'}>{user ? (ru ? 'Открыть кабинет' : 'Open dashboard') : (ru ? 'Создать аккаунт' : 'Create an account')} <ArrowRight size={16}/></Link></div>
      </section>
      <SupportSection/>
    </div>
  </main>;
}

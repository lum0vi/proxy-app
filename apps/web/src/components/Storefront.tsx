import { memo, useMemo, useState } from 'react';
import { BalanceSliders } from './BalanceSliders';
import { rubPrice } from '../lib/balance';
import { ArrowRight, BarChart3, ChevronDown, Clock3, Code2, SquareTerminal, KeyRound, Terminal, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePreferences } from '../lib/preferences';
import { concurrentRequestSummary, money, type PriceRates, type StoreCatalog } from '../lib/store';
import { useRemote } from '../lib/useRemote';
import { ModelCatalog, UsageEstimator } from './UsageEstimator';
import { Capabilities } from './Capabilities';
import { SupportSection } from './Support';
import { FlowLines } from './FlowLines';
import { ApiGatewayVisual } from './ApiGatewayVisual';
import { ChatIcon } from './ChatIcon';
import { ProviderBenefits } from './ProviderBenefits';
import { PurchaseGuideLinks } from './PurchaseGuideLinks';

const RatesTable = memo(ModelCatalog);

const faq = [
  ['Что я получу после оплаты?', 'Персональный API-ключ с балансом на сумму покупки. Один баланс используется для всех доступных моделей.', 'What do I get after payment?', 'A personal API key with a balance equal to the purchase price. All available models use that balance.'],
  ['Как считается расход?', 'У каждой модели свои ставки за входные токены, кэш и ответ. При включённом тарифе для длинного контекста он тоже учитывается. В кабинете видны списания по запросам.', 'How is usage calculated?', 'Each model has its own rates for input, cached input, and output. A long-context rate applies when configured. The dashboard shows charges by request.'],
  ['Что значит «запросы одновременно»?', 'Пока модель отвечает, запрос считается активным. При лимите 2 на один ключ третий запрос вернёт ошибку 429, если первые два ещё выполняются. Повторите его, когда один из них завершится.', 'What does “requests at once” mean?', 'A model request counts as active until it finishes. With a limit of two per key, a third request returns a 429 error while the first two are still running. Retry after one of them finishes.'],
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
    ? { headline: 'API-ключи и токены', accent: 'для нейросетей', description: 'Один API-ключ для доступных моделей GPT, Claude, Gemini, Grok, DeepSeek и GPT Image. Подключите Codex, Claude Code, OpenCode или своё приложение.', choose: 'Купить API-ключ', setup: 'Как подключить', keyPrice: 'Баланс API-ключа', packages: 'Выберите баланс в долларах или стоимость в рублях. Суммы пересчитываются автоматически.', calculation: 'Сколько стоит запрос?', calcNote: 'Сравните модели на своём контексте и оцените расход баланса.', models: 'Модели и ставки', rates: 'Розничные цены в USD за 1 млн токенов или за изображение. Доступность обновляется автоматически.', how: 'Как использовать Ksapi?' }
    : { headline: 'API keys and tokens', accent: 'for AI models', description: 'One API key for available GPT, Claude, Gemini, Grok, DeepSeek, and GPT Image models. Connect Codex, Claude Code, OpenCode, or your own app.', choose: 'Buy an API key', setup: 'Set up your client', keyPrice: 'API key balance', packages: 'Choose your balance in USD or the price in rubles. Both amounts update together.', calculation: 'What does a request cost?', calcNote: 'Compare models with your own context and estimate your usage.', models: 'Models and rates', rates: 'Retail rates in USD per million tokens or per image. Model availability updates automatically.', how: 'How do I use Ksapi?' };
  const guides = [
    {
      icon: SquareTerminal, title: ru ? 'Для разработки' : 'For development',
      description: ru ? 'Подключайте AI-модели к своим приложениям, агентам и инструментам программирования.' : 'Connect AI models to your apps, agents, and coding tools.',
      steps: ru ? ['Приобретите API-ключ.', 'Выберите среду для работы с AI.', 'Подключите ключ по инструкции для вашей среды.']
        : ['Purchase an API key.', 'Choose your development environment.', 'Follow the setup guide for your environment.'],
      action: ru ? 'Настроить подключение' : 'Set up a connection', to: '/setup',
    },
    {
      icon: ChatIcon, title: ru ? 'Для повседневных задач' : 'For everyday tasks',
      description: ru ? 'Общайтесь с GPT, Claude и Gemini в AI-чате. Разбирайте сложные темы, пишите тексты и обсуждайте идеи.' : 'Chat with GPT, Claude, and Gemini. Explore a tricky topic, draft a text, or talk through an idea.',
      steps: ru ? ['Приобретите API-ключ.', 'Откройте AI-чат и добавьте ключ в настройках.', 'Выберите модель и отправьте первое сообщение.']
        : ['Purchase an API key.', 'Open AI Chat and add your key in settings.', 'Choose a model and send your first message.'],
      action: ru ? 'Перейти в AI-чат' : 'Open AI Chat', to: '/dashboard/chat?from=%2F',
    },
  ];

  return <main className="storefront" id="main">
    <section className="store-hero">
      <FlowLines/>
      <div className="shell-width store-hero-layout">
        <div className="store-hero-copy">
          <div className="store-protocol"><Terminal size={17}/> OPENAI · ANTHROPIC · GEMINI API</div>
          <h1>{copy.headline}{' '}<span>{copy.accent}</span></h1>
          <p>{copy.description}</p>
          <div className="store-actions">
            <Link className="button large" to="/#pricing">{copy.choose}<ArrowRight size={24} aria-hidden="true"/></Link>
            <Link className="button large ghost" to="/setup"><Code2 size={18}/>{copy.setup}</Link>
          </div>
          <div className="store-hero-benefits"><span><KeyRound size={16}/>{ru ? 'Разовая оплата' : 'One-time purchase'}</span><span><BarChart3 size={16}/>{ru ? 'Учёт по запросам' : 'Per-request usage'}</span></div>
        </div>
        <ApiGatewayVisual>
          <span className="store-api-panel"><i className={available ? 'ready' : ''}/>{catalog.loading ? (ru ? 'Проверяем доступ' : 'Checking access') : available ? (ru ? 'Ключи доступны' : 'Keys available') : (ru ? 'Покупка пока недоступна' : 'Purchases unavailable')}</span>
        </ApiGatewayVisual>
      </div>
    </section>

    <div className="shell-width store-content">
      <ProviderBenefits/>
      <Capabilities/>
      <section className="store-section" id="how" aria-labelledby="how-title">
        <div className="store-section-heading centered"><div>
          <h2 id="how-title">{copy.how}</h2>
          <p>{ru ? 'Выберите подходящий для вас способ работы с AI.' : 'Choose how you want to work with AI.'}</p>
        </div></div>
        <div className="capabilities-grid">{guides.map(({ icon: Icon, title, description, steps, action, to }) => (
          <article className="capability usage-guide" key={to}>
            <span className="capability-icon"><Icon size={22}/></span>
            <h3>{title}</h3><p>{description}</p>
            <div className="guide-instructions">
              <h4>{ru ? 'Как начать' : 'Getting started'}</h4>
              <ol>{steps.map(step => <li key={step}>{step}</li>)}</ol>
            </div>
            <Link className="button wide ghost" to={to}>{action}<ArrowRight size={16}/></Link>
          </article>
        ))}</div>
      </section>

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

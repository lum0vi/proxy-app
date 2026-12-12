import { ArrowRight, BarChart3, ChevronDown, Clock3, Code2, SquareTerminal, KeyRound, Terminal, Zap } from 'lucide-react';
import { useState } from 'react';
import { BalanceSelector } from './BalanceSelector';
import { normalizedBalance, validBalance } from '../lib/balance';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePreferences } from '../lib/preferences';
import { concurrentRequestSummary, money, type PriceRates, type StoreCatalog } from '../lib/store';
import { useRemote } from '../lib/useRemote';
import { ModelCatalog, UsageEstimator } from './UsageEstimator';
import { Capabilities } from './Capabilities';
import { SupportSection } from './Support';
import { ApiGatewayVisual } from './ApiGatewayVisual';
import { ChatIcon } from './ChatIcon';
import { ProviderBenefits } from './ProviderBenefits';
import { PurchaseGuideLinks } from './PurchaseGuideLinks';

const faq = [
  ['Что я получаю после оплаты?', 'Персональный API-ключ с балансом на сумму покупки. Один баланс используется для всех доступных моделей.', 'What do I receive after payment?', 'A personal API key with a balance equal to the purchase price. All available models use that balance.'],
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
  const bounds = catalog.data?.balancePurchase;
  const [chosenBalance, setChosenBalance] = useState<string>();
  const balance = chosenBalance ?? bounds?.default ?? '';
  const balanceValid = bounds && validBalance(balance, bounds);
  const available = Boolean(product && product.inventory > 0);
  const copy = ru
    ? { headline: 'API-ключи и токены', accent: 'для нейросетей', description: 'Один API-ключ для доступных моделей GPT, Claude, Gemini, Grok, DeepSeek и GPT Image. Подключите Codex, Claude Code, OpenCode или своё приложение.', choose: 'Купить API-ключ', setup: 'Как подключить', keyPrice: 'API-ключ с вашим балансом', packages: 'Укажите нужную сумму в рублях. Она целиком поступит на отдельный баланс вашего ключа и будет доступна для всех его моделей.', calculation: 'Сколько стоит запрос?', calcNote: 'Сравните модели на своём контексте и оцените расход.', models: 'Модели и ставки', rates: 'Розничные цены в рублях за 1 млн токенов или за изображение. Доступность обновляется автоматически.', how: 'Как использовать Ksapi?' }
    : { headline: 'API keys and tokens', accent: 'for AI models', description: 'One API key for available GPT, Claude, Gemini, Grok, DeepSeek, and GPT Image models. Connect Codex, Claude Code, OpenCode, or your own app.', choose: 'Buy an API key', setup: 'Set up your client', keyPrice: 'An API key with your balance', packages: 'Choose an amount in RUB. It goes in full to your key’s own balance, shared across the models available to that key.', calculation: 'What does a request cost?', calcNote: 'Compare models with your own context and estimate your spending.', models: 'Models and rates', rates: 'Retail rates in RUB per million tokens or per image. Model availability updates automatically.', how: 'How do I use Ksapi?' };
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
        <div className="store-hero-visual">
          <ApiGatewayVisual/>
          <div className="store-api-panel"><span><i className={available ? 'ready' : ''}/>{catalog.loading ? (ru ? 'Проверяем доступ' : 'Checking access') : available ? (ru ? 'Ключи доступны' : 'Keys available') : (ru ? 'Покупка пока недоступна' : 'Purchases unavailable')}</span><code>POST /v1/responses</code></div>
        </div>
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
        {catalog.loading ? <p role="status" className="store-muted">{ru ? 'Загружаем условия покупки…' : 'Loading purchase options…'}</p> : catalog.error
          ? <div className="store-notice" role="status"><span>{ru ? 'Не удалось загрузить условия покупки.' : 'Could not load purchase options.'}</span><button type="button" className="button small ghost" onClick={() => void catalog.reload()}>{ru ? 'Повторить' : 'Retry'}</button></div>
          : product && bounds ? <div className="balance-purchase-panel">
            <BalanceSelector value={balance} onChange={setChosenBalance} bounds={bounds}/>
            <aside className="balance-purchase-summary">
              <span className="checkout-kicker">{ru ? 'ВАШ API-КЛЮЧ' : 'YOUR API KEY'}</span>
              <div className="balance-summary-price"><small>{ru ? 'К оплате' : 'Amount to pay'}</small><strong>{balanceValid ? money(normalizedBalance(balance), locale) : '—'}</strong></div>
              <div className="summary-credit"><span>{ru ? 'На баланс ключа' : 'Key balance'}</span><b>{balanceValid ? money(normalizedBalance(balance), locale) : '—'}</b></div>
              <ul className="package-details">
                <li><Clock3 size={17}/>{ru ? 'Баланс без срока действия' : 'Balance with no expiry'}</li>
                <li><Zap size={17}/>{concurrentRequestSummary(product.concurrencyLimit, locale)}</li>
                <li><KeyRound size={17}/>{ru ? 'Можно пополнять тот же ключ' : 'Top up the same key anytime'}</li>
              </ul>
              {available && balanceValid ? <Link className="button wide large" to={`/dashboard/buy?amount=${normalizedBalance(balance)}`}>{copy.choose}<ArrowRight size={18}/></Link>
                : <button className="button wide" type="button" disabled>{available ? (ru ? 'Укажите сумму' : 'Enter an amount') : (ru ? 'Продажи недоступны' : 'Sales unavailable')}</button>}
              <p>{ru ? 'Разовая оплата. Никаких автоматических списаний.' : 'One-time payment. No automatic charges.'}</p>
            </aside>
          </div> : <p className="store-muted">{ru ? 'Продажи пока недоступны.' : 'Sales are currently unavailable.'}</p>}
        <p className="store-price-note">{ru ? 'Баланс и списания — в рублях. Выбранная сумма целиком поступает на ключ. Способы оплаты показаны при оформлении.' : 'Balance and usage are in RUB. The selected amount is credited in full. Available payment methods are shown at checkout.'}</p>
      </section>

      <section className="store-section" id="calculator">
        <div className="store-section-heading"><div><h2>{copy.calculation}</h2><p>{copy.calcNote}</p></div></div>
        {catalog.data && <UsageEstimator products={product ? [product] : products} exchange={rates} balanceRub={balanceValid ? normalizedBalance(balance) : undefined}/>}
      </section>

      <section className="store-section" id="models">
        <div className="store-section-heading centered"><div><h2>{copy.models}</h2><p>{copy.rates}</p></div><Link to="/docs#api">{ru ? 'Описание API' : 'API reference'} <ArrowRight size={15}/></Link></div>
        {catalog.data && <ModelCatalog products={product ? [product] : products} exchange={rates}/>}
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

import {
  Activity, ArrowRight, BarChart3, CircleDollarSign,
  CreditCard, Eye, Gauge, KeyRound, LayoutDashboard,
  LockKeyhole, LogOut, Menu, MessageCircle, Package, Plus, RefreshCw, Server,
  ShieldCheck, ShoppingBag, TerminalSquare, UserRound, Users, Wallet,
  X, Zap,
} from 'lucide-react';
import { Fragment, lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams,
} from 'react-router-dom';
import { api, ApiError } from './lib/api';
import { useAuth, type User } from './lib/auth';
import { usePreferences, type Locale } from './lib/preferences';
import { useRemote } from './lib/useRemote';
import { money, paymentMethodLabel, type CustomerKey, type CustomerKeySummary, type ModelOption, type PriceRates, type PaymentMethod, type PaymentCurrency, type StoreCatalog } from './lib/store';
import { connectionSnippets, exampleKey } from './lib/setup';
import { CodeBlock, CopyButton } from './components/CodeBlock';
import { ChatIcon } from './components/ChatIcon';
import { PreferenceControls } from './components/PreferenceControls';
import { AdminVideos } from './components/AdminVideos';
import { MediaDocs } from './components/MediaDocs';
import { Storefront } from './components/Storefront';
import { PriceCurrencies } from './components/PriceCurrencies';
import { cryptoPayments } from './lib/store';
import { CryptoInvoice } from './components/CryptoInvoice';
import { AdminPayments } from './components/AdminPayments';
import { ProviderBalances } from './components/ProviderBalances';
import { AdminUserKeys, ProviderKeys } from './components/ProviderKeys';
import { supportTelegram } from './components/Support';
import { SeoMetadata } from './components/SeoMetadata';
import { useAppOrigin } from './lib/useAppOrigin';
import consentDocument from './content/consent-version.json';
import agreementDocument from './content/terms-version.json';
import offerDocument from './content/offer-version.json';

const PurchaseGuide = lazy(() => import('./components/PurchaseGuides').then(module => ({ default: module.PurchaseGuide })));
const ModelChat = lazy(() => import('./components/ModelChat'));
const ClientSetup = lazy(() => import('./components/ClientSetup').then(module => ({ default: module.ClientSetup })));
const LegalDocument = lazy(() => import('./components/LegalDocument'));

type AnyRecord = Record<string, unknown>;

interface Order {
  id: string;
  status: string;
  paymentProvider: string;
  amount: string | null;
  currency: string | null;
  creditAmount: string;
  usdRubRate: string | null;
  exchangeRateAt: string | null;
  checkoutUrl: string | null;
  metadata: Record<string, unknown>;
  reservedUntil: string;
  paidAt: string | null;
  fulfilledAt: string | null;
  createdAt: string;
  productName: string;
  topUpKeyId: string | null;
  apiKeyId: string | null;
  keyHint: string | null;
}

function Brand({ compact = false }: { compact?: boolean }) {
  return <Link to="/" className="brand" aria-label="Ksapi home">
    <img className="brand-mark" src="/ksapi-mark.svg" alt="" width="34" height="34"/>
    {!compact && <span>Ks<span className="accent-text">Api</span></span>}
  </Link>;
}

function PublicHeader() {
  const { user, loading } = useAuth();
  const { t, locale } = usePreferences();
  const { pathname } = useLocation();
  const ru = locale === 'ru';
  const links = [
    ['/#benefits', ru ? 'Выгода' : 'Savings'], ['/#compare', ru ? 'Возможности' : 'Capabilities'], ['/#pricing', ru ? 'Пакеты' : 'Packages'], ['/#models', ru ? 'Модели' : 'Models'],
    ['/#calculator', ru ? 'Калькулятор' : 'Calculator'], ['/setup', ru ? 'Подключение' : 'Setup'],
  ] as const;
  return <header className="public-header shell-width">
    <Brand />
    <nav className="public-nav" aria-label={ru ? 'Разделы сайта' : 'Site sections'}>
      {links.map(([to, label]) => <Link key={to} to={to}>{label}</Link>)}
    </nav>
    <div className="header-actions">
      <PreferenceControls />
      <Link className="button small public-chat-link" to={{ pathname: '/dashboard/chat', search: `?${new URLSearchParams({ from: pathname })}` }} aria-label={t('modelChat')}>
        <ChatIcon size={18}/>{t('modelChat')}
      </Link>
      <Link className="button small" to={user ? '/dashboard' : '/login'}>{user || loading ? t('dashboard') : t('login')} <ArrowRight size={15}/></Link>
    </div>
  </header>;
}

function PublicFooter() {
  const { t, locale } = usePreferences();
  return <footer className="public-footer shell-width">
    <Brand />
    <p suppressHydrationWarning>© {new Date().getFullYear()} Ksapi</p>
    <div><Link to="/api-keys">{locale === 'ru' ? 'Купить API-ключ' : 'Buy an API key'}</Link><Link to="/tokens">{locale === 'ru' ? 'Токены и цены' : 'Tokens and pricing'}</Link><Link to="/codex-api">{locale === 'ru' ? 'API для Codex' : 'Codex API'}</Link></div>
    <div><Link to="/docs">{t('docs')}</Link><a href="/openapi.yaml" target="_blank" rel="noreferrer">OpenAPI</a><a href="/health/serving" target="_blank" rel="noreferrer">{locale === 'ru' ? 'Статус API' : 'API status'}</a><Link to="/#faq">FAQ</Link><a href={supportTelegram.href} target="_blank" rel="noopener noreferrer">{locale === 'ru' ? 'Поддержка' : 'Support'} · {supportTelegram.handle}</a></div>
    <div><Link to="/offer">{locale === 'ru' ? 'Публичная оферта' : 'Public offer'}</Link><Link to="/terms">{locale === 'ru' ? 'Пользовательское соглашение' : 'User agreement'}</Link><Link to="/consent">{locale === 'ru' ? 'Согласие на обработку данных' : 'Personal data consent'}</Link><Link to="/privacy">{locale === 'ru' ? 'Конфиденциальность' : 'Privacy'}</Link></div>
    <small className="public-footer-owner" lang="ru">самозанятый Колесников Иван Дмитриевич ИНН: 772609381173</small>
  </footer>;
}

function LandingPage() {
  return <div className="marketing-page"><PublicHeader/><Storefront/><PublicFooter/></div>;
}

function GuidePage({ slug }: { slug: 'api-keys' | 'tokens' | 'codex-api' }) {
  return <div className="marketing-page"><PublicHeader/><Suspense fallback={<Loading/>}><PurchaseGuide slug={slug}/></Suspense><PublicFooter/></div>;
}

function LegalPage({ document }: { document: 'offer' | 'terms' | 'consent' | 'privacy' }) {
  return <div className="marketing-page"><PublicHeader/><Suspense fallback={<Loading/>}><LegalDocument document={document}/></Suspense><PublicFooter/></div>;
}

function NotFoundPage() {
  const { locale } = usePreferences();
  return <div className="marketing-page"><PublicHeader/><main className="shell-width not-found"><span className="eyebrow">404</span><h1>{locale === 'ru' ? 'Страница не найдена' : 'Page not found'}</h1><p>{locale === 'ru' ? 'Проверьте адрес или перейдите к моделям и API-ключам Ksapi.' : 'Check the address or explore Ksapi models and API keys.'}</p><Link className="button" to="/">{locale === 'ru' ? 'На главную' : 'Back to home'}<ArrowRight size={18}/></Link></main><PublicFooter/></div>;
}

function SetupPage() {
  const { locale } = usePreferences();
  const ru = locale === 'ru';
  const catalog = useRemote(() => api<StoreCatalog>('/api/products'));
  const models = [...new Map<string, ModelOption>(catalog.data?.products.flatMap((product) => product.models.map((rate) => [`${rate.protocol}/${rate.model}`, rate] as const))).values()];
  return <div className="marketing-page"><PublicHeader/>
    <main className="shell-width setup-page">
      <div className="store-section-heading">
        <div><h1>{ru ? 'Подключение Ksapi' : 'Connect to Ksapi'}</h1><p>{ru ? 'От установки клиента до первого ответа — с командами для вашей системы.' : 'From installing a client to your first response, with commands for your system.'}</p></div>
        <Link to="/docs">{ru ? 'Документация' : 'Documentation'} <ArrowRight size={17}/></Link>
      </div>
      <p className="store-muted">{ru ? 'Доступные для вашего ключа модели показаны в кабинете.' : 'Find the models available for your key in the dashboard.'}</p>
      <Suspense fallback={<Loading/>}><ClientSetup models={models}/></Suspense>
    </main>
    <PublicFooter/>
  </div>;
}

function ScrollToRoute() {
  const { pathname, search, hash, key } = useLocation();
  const previous = useRef<{ pathname: string; search: string } | null>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const samePage = previous.current?.pathname === pathname;
      const filterChanged = samePage && previous.current?.search !== search;
      previous.current = { pathname, search };
      if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: samePage ? 'auto' : 'instant' });
      else if (!filterChanged) window.scrollTo({ top: 0, behavior: samePage ? 'auto' : 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname, search, hash, key]);
  return null;
}

const docsCopy = {
  ru: {
    eyebrow: 'Документация Ksapi',
    title: 'От покупки ключа до первого запроса',
    lead: 'Оплатите API-ключ один раз и используйте один баланс в Codex, Claude Code, OpenCode и других совместимых клиентах.',
    start: 'Начало работы', platform: 'API и оплата',
    overview: 'Обзор', quickstart: 'Быстрый старт', codex: 'Codex CLI / App', api: 'SDK и REST API', billing: 'Ключи и оплата', errors: 'Ошибки',
    overviewTitle: 'Как устроен сервис',
    overviewText: 'Один ключ открывает доступные модели GPT, Claude, Gemini, Grok, DeepSeek и GPT Image. Выберите модель и её API; расход списывается с общего баланса ключа.',
    nativeTitle: 'API для разных моделей', nativeText: 'Поддерживаются Responses, Chat Completions, Anthropic Messages, Gemini и генерация изображений.',
    prepaidTitle: 'Ключ с предоплаченным балансом', prepaidText: 'Выбранная сумма USD целиком поступает на ключ. Бессрочный ключ можно пополнять по мере расхода.',
    safeTitle: 'История расходов', safeText: 'Проверяйте остаток и списания по каждому запросу в разделе «Расход».',
    quickTitle: 'Четыре шага до запуска',
    steps: [
      ['Создайте аккаунт', 'Зарегистрируйтесь по почте и откройте «Купить ключ».'],
      ['Выберите пакет', 'Проверьте сумму и доступные модели.'],
      ['Оплатите один раз', 'Оплатите счёт в рублях через СБП. После подтверждения оплаты ключ выдаётся автоматически.'],
      ['Скопируйте ключ', 'Откройте «API-ключи», нажмите «Показать» и сохраните pk_live_… в менеджере секретов.'],
    ],
    codexTitle: 'Подключение Codex',
    codexText: 'Добавьте пользовательский конфиг в ~/.codex/config.toml. Проектный .codex/config.toml не подходит для model_providers. Base URL уже включает /v1.',
    authTitle: 'Передайте ключ',
    authText: 'Экспортируйте переменную перед запуском Codex. Этот профиль читает ключ из окружения; для POSIX-оболочки используйте команду ниже.',
    apiTitle: 'Прямой API и OpenAI SDK',
    apiText: 'Получите доступные модели через GET /v1/models и выберите подходящий маршрут. Для длинных сессий отправляйте историю в каждом запросе или используйте сжатие контекста, если модель его поддерживает.',
    endpointsTitle: 'Поддерживаемые маршруты',
    endpoint: 'Маршрут', purpose: 'Назначение',
    billingTitle: 'Что именно покупает пользователь',
    billingText: 'Баланс и расход ведутся в USD. Оплатить в рублях можно через СБП. Курс и сумма в рублях фиксируются при создании счёта. Чтобы пополнить ключ, откройте «Расход» и нажмите «Пополнить ключ».',
    noticesTitle: 'Уведомления', noticesText: 'Мы отправляем письмо после выдачи ключа и при низком остатке.',
    errorsTitle: 'Типовые ответы API',
    errorRows: [
      ['401 INVALID_API_KEY', 'Ключ отсутствует или неверен.'],
      ['403 API_KEY_INACTIVE', 'Ключ отозван или отключён.'],
      ['402 CREDITS_EXHAUSTED', 'Баланс закончился. Пополните ключ в кабинете.'],
      ['409 NO_UPSTREAM_CAPACITY', 'У провайдера временно нет свободного места для новой продажи.'],
      ['429 KEY_CONCURRENCY_LIMIT', 'Достигнут лимит одновременных запросов ключа.'],
      ['503 UPSTREAM_UNAVAILABLE', 'Провайдер недоступен; повторите запрос с backoff.'],
    ],
    fullSpec: 'Открыть OpenAPI-спецификацию', buyNow: 'Купить ключ',
  },
  en: {
    eyebrow: 'Ksapi documentation',
    title: 'From buying a key to your first request',
    lead: 'Pay once for an API key and use one balance across Codex, Claude Code, OpenCode, and other compatible clients.',
    start: 'Getting started', platform: 'API and billing',
    overview: 'Overview', quickstart: 'Quickstart', codex: 'Codex CLI / App', api: 'SDK and REST API', billing: 'Keys and billing', errors: 'Errors',
    overviewTitle: 'How the service works',
    overviewText: 'One key unlocks available GPT, Claude, Gemini, Grok, DeepSeek, and GPT Image models. Choose a model and its API; every request draws from the same key balance.',
    nativeTitle: 'APIs for different models', nativeText: 'Use Responses, Chat Completions, Anthropic Messages, Gemini, or image generation.',
    prepaidTitle: 'Key with a prepaid balance', prepaidText: 'The selected USD amount goes to the key. You can top up a key with no expiration as needed.',
    safeTitle: 'Usage history', safeText: 'Check your balance and per-request charges under Usage.',
    quickTitle: 'Four steps to start',
    steps: [
      ['Create an account', 'Register with your email and open “Buy a key”.'],
      ['Choose a package', 'Check the amount and available models.'],
      ['Pay once', 'Pay in rubles via SBP. Your key is issued automatically after payment confirmation.'],
      ['Copy the key', 'Open “API keys”, choose “Reveal”, and store pk_live_… in a secret manager.'],
    ],
    codexTitle: 'Connect Codex',
    codexText: 'Add the provider to your user-level ~/.codex/config.toml. A project .codex/config.toml cannot define model_providers. The Base URL already includes /v1.',
    authTitle: 'Provide the key',
    authText: 'Export the variable before starting Codex. This profile reads its key from the environment; the command below uses a POSIX shell.',
    apiTitle: 'Direct API and OpenAI SDK',
    apiText: 'Use GET /v1/models to see the models your key can use, then choose the matching route. For long sessions, send your conversation history or use context compaction if the model supports it.',
    endpointsTitle: 'Supported routes', endpoint: 'Endpoint', purpose: 'Purpose',
    billingTitle: 'What the customer buys',
    billingText: 'Balances and usage are in USD. You can pay in rubles via SBP. The exchange rate and RUB amount are fixed when the invoice is created. To add funds, open Usage and choose “Top up key”.',
    noticesTitle: 'Notifications', noticesText: 'We send an email when the key is issued and when its balance runs low.',
    errorsTitle: 'Common API responses',
    errorRows: [
      ['401 INVALID_API_KEY', 'The key is missing or invalid.'],
      ['403 API_KEY_INACTIVE', 'The key is revoked or disabled.'],
      ['402 CREDITS_EXHAUSTED', 'The balance is exhausted. Top up the key in your dashboard.'],
      ['409 NO_UPSTREAM_CAPACITY', 'The provider has no capacity for another sale.'],
      ['429 KEY_CONCURRENCY_LIMIT', 'The key has reached its concurrent request limit.'],
      ['503 UPSTREAM_UNAVAILABLE', 'The provider is unavailable; retry with backoff.'],
    ],
    fullSpec: 'Open the OpenAPI specification', buyNow: 'Buy a key',
  },
};

function DocsPage() {
  const { locale } = usePreferences();
  const copy = docsCopy[locale];
  const snippets = connectionSnippets(useAppOrigin());
  const authSnippet = `export KSAPI_API_KEY="${exampleKey}"`;
  const endpoints = [
    ['GET /v1/models', 'Каталог моделей ключа', 'Models available to the key'],
    ['POST /v1/responses', 'GPT и Grok · потоковые ответы', 'GPT and Grok · streaming'],
    ['POST /v1/responses/compact', 'Сжатие контекста', 'Context compaction'],
    ['POST /v1/chat/completions', 'Chat Completions, включая DeepSeek', 'Chat Completions, including DeepSeek'],
    ['POST /v1/messages', 'Claude · Anthropic Messages', 'Claude · Anthropic Messages'],
    ['POST /v1/messages/count_tokens', 'Подсчёт токенов Claude', 'Count Claude tokens'],
    ['GET /v1beta/models', 'Доступные модели Gemini', 'Available Gemini models'],
    ['POST /v1beta/models/{model}:generateContent', 'Gemini · ответ JSON', 'Gemini · JSON response'],
    ['POST /v1beta/models/{model}:streamGenerateContent', 'Gemini · потоковый ответ', 'Gemini · streaming response'],
    ['POST /v1beta/models/{model}:countTokens', 'Подсчёт токенов Gemini', 'Count Gemini tokens'],
    ['POST /v1/images/generations', 'Генерация изображений', 'Image generation'],
    ['POST /v1/images/edits', 'Редактирование изображений · JSON / multipart', 'Image editing · JSON / multipart'],
    ['POST /v1/videos', 'Создание задачи генерации видео', 'Create a video generation job'],
    ['GET /v1/videos/{id}', 'Статус видео', 'Video job status'],
    ['GET /v1/videos/{id}/content', 'Скачать готовое видео', 'Download a completed video'],
  ];
  const nav = [
    [copy.start, [['overview', copy.overview], ['quickstart', copy.quickstart], ['codex', copy.codex]]],
    [copy.platform, [['api', copy.api], ['media', locale === 'ru' ? 'Изображения и видео' : 'Images and videos'], ['billing', copy.billing], ['errors', copy.errors]]],
  ] as const;
  return <div className="docs-page">
    <PublicHeader />
    <main>
      <section className="docs-hero shell-width">
        <span className="eyebrow"><TerminalSquare size={14}/>{copy.eyebrow}</span>
        <h1>{copy.title}</h1><p>{copy.lead}</p>
        <div><Link className="button" to="/dashboard/buy">{copy.buyNow}<ArrowRight size={16}/></Link><a className="button ghost" href="/openapi.yaml" target="_blank" rel="noreferrer">OpenAPI</a></div>
      </section>
      <div className="docs-layout shell-width">
        <aside className="docs-sidebar" aria-label="Documentation navigation">
          {nav.map(([group, links]) => <div key={group}><span>{group}</span>{links.map(([id, label]) => <Link to={`/docs#${id}`} key={id}>{label}</Link>)}</div>)}
        </aside>
        <article className="docs-content">
          <section id="overview" className="docs-section"><h2>{copy.overviewTitle}</h2><p className="docs-lead">{copy.overviewText}</p>
            <div className="docs-feature-grid"><article><TerminalSquare/><h3>{copy.nativeTitle}</h3><p>{copy.nativeText}</p></article><article><CreditCard/><h3>{copy.prepaidTitle}</h3><p>{copy.prepaidText}</p></article><article><Gauge/><h3>{copy.safeTitle}</h3><p>{copy.safeText}</p></article></div>
          </section>
          <section id="quickstart" className="docs-section"><h2>{copy.quickTitle}</h2><ol className="docs-steps">{copy.steps.map(([title, text], index) => <li key={title}><b>{index + 1}</b><div><h3>{title}</h3><p>{text}</p></div></li>)}</ol></section>
          <section id="codex" className="docs-section"><h2>{copy.codexTitle}</h2><p>{copy.codexText}</p><CodeBlock code={snippets.codex} label="~/.codex/config.toml"/><h3>{copy.authTitle}</h3><p>{copy.authText}</p><CodeBlock code={authSnippet} label="Terminal"/></section>
          <section id="api" className="docs-section"><h2>{copy.apiTitle}</h2><p>{copy.apiText}</p><div className="docs-code-pair"><CodeBlock code={snippets.curl} label="curl"/><CodeBlock code={snippets.node} label="Node.js / TypeScript"/></div><Link className="docs-link" to="/setup">{locale === 'ru' ? 'Примеры для других моделей и клиентов' : 'Examples for other models and clients'}<ArrowRight size={15}/></Link><h3>{copy.endpointsTitle}</h3><div className="docs-table"><table><thead><tr><th>{copy.endpoint}</th><th>{copy.purpose}</th></tr></thead><tbody>{endpoints.map(([path, ru, en]) => <tr key={path}><td><code>{path}</code></td><td>{locale === 'ru' ? ru : en}</td></tr>)}</tbody></table></div><a className="docs-link" href="/openapi.yaml" target="_blank" rel="noreferrer">{copy.fullSpec}<ArrowRight size={15}/></a></section>
          <MediaDocs/>
          <section id="billing" className="docs-section"><h2>{copy.billingTitle}</h2><p className="docs-lead">{copy.billingText}</p><div className="docs-note-grid"><article><Activity/><h3>{copy.noticesTitle}</h3><p>{copy.noticesText}</p></article></div></section>
          <section id="errors" className="docs-section"><h2>{copy.errorsTitle}</h2><dl className="error-catalog">{copy.errorRows.map(([code, text]) => <div key={code}><dt><code>{code}</code></dt><dd>{text}</dd></div>)}</dl></section>
        </article>
      </div>
    </main>
    <PublicFooter />
  </div>;
}

function AuthLayout({ children }: { children: ReactNode }) {
  return <div className="auth-page">
    <div className="auth-panel"><div className="auth-top"><Brand/><PreferenceControls/></div>{children}</div>
    <div className="auth-art"><div className="orb one"/><div className="orb two"/><blockquote>“OpenAI-compatible routing with billing you can actually audit.”</blockquote></div>
  </div>;
}

function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { login, register } = useAuth();
  const { t, locale } = usePreferences();
  const ru = locale === 'ru';
  const [codeSent, setCodeSent] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const requested = new URLSearchParams(location.search).get('next');
  const next = requested && /^\/dashboard(?:[/?]|$)/.test(requested) && !/[\\\r\n]/.test(requested) ? requested : '/dashboard';
  const alternative = mode === 'login' ? '/register' : '/login';
  const authLink = requested ? `${alternative}?${new URLSearchParams({ next })}` : alternative;
  const resetLink = requested ? `/password-reset?${new URLSearchParams({ next })}` : '/password-reset';
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showValidation, setShowValidation] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setShowValidation(false); setBusy(true); setError('');
    const form = new FormData(event.currentTarget);
    const acceptance = {
      consentAccepted: form.get('consentAccepted') === 'on', consentVersion: consentDocument.version,
      agreementAccepted: form.get('agreementAccepted') === 'on', agreementVersion: agreementDocument.version,
    };
    try {
      if (mode === 'login') await login(String(form.get('email')), String(form.get('password')));
      else if (!codeSent) {
        await api('/api/auth/register/code', { method: 'POST', body: JSON.stringify({ ...Object.fromEntries(form), ...acceptance }) });
        setCodeSent(true);
        return;
      } else await register(String(form.get('name')), String(form.get('email')), String(form.get('password')), String(form.get('code')), acceptance);
      navigate(next, { replace: true });
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <AuthLayout>
      <form className="auth-card" data-show-validation={showValidation} onInvalid={() => setShowValidation(true)} onSubmit={submit}>
        <h1>{t(mode)}</h1>
        <p>{mode === 'login' ? t('noAccount') : t('haveAccount')} <Link className="auth-link" to={authLink}>{t(mode === 'login' ? 'register' : 'login')}</Link></p>
        {error && <div className="form-error">{error}</div>}
        {mode === 'register' && <Field label={t('name')} name="name" autoComplete="name" required minLength={2}/>}
        <Field label={t('email')} name="email" type="email" autoComplete="email" readOnly={mode === 'register' && codeSent} required/>
        <Field label={t('password')} name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={8}/>
        {mode === 'register' && <div className="registration-consent">
          <input id="registration-agreement" name="agreementAccepted" type="checkbox" required aria-labelledby="registration-agreement-label"/>
          <a id="registration-agreement-label" href="/terms" target="_blank" rel="noopener noreferrer" className="auth-link">
            {ru ? 'Я принимаю пользовательское соглашение' : 'I accept the user agreement'}
          </a>
        </div>}
        {mode === 'register' && <div className="registration-consent">
          <input id="registration-consent" name="consentAccepted" type="checkbox" required aria-labelledby="registration-consent-label"/>
          <a id="registration-consent-label" href="/consent" target="_blank" rel="noopener noreferrer" className="auth-link">
            {ru ? 'Я согласен на обработку персональных данных' : 'I consent to the processing of my personal data'}
          </a>
        </div>}
        {mode === 'login' && <div className="auth-actions"><Link className="auth-link" to={resetLink}>{ru ? 'Забыли пароль?' : 'Forgot password?'}</Link></div>}
        {mode === 'register' && codeSent && <>
          <p>{ru ? 'Мы отправили код на указанную почту. Он действует 10 минут.' : 'We emailed you a code. It expires in 10 minutes.'}</p>
          <Field label={ru ? 'Код из письма' : 'Email verification code'} name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoFocus/>
          <div className="auth-actions">
            <button type="button" className="auth-link" disabled={busy} onClick={() => { setCodeSent(false); setShowValidation(false); setError(''); }}>{ru ? 'Изменить почту или запросить новый код' : 'Change email or request another code'}</button>
          </div>
        </>}
        <button className="button wide large" disabled={busy}>{busy ? t('loading') : mode === 'register' && !codeSent ? (ru ? 'Получить код' : 'Send verification code') : t(mode)} <ArrowRight size={17}/></button>
      </form>
  </AuthLayout>;
}

function PasswordResetPage() {
  const { t, locale } = usePreferences();
  const ru = locale === 'ru';
  const { search } = useLocation();
  const next = new URLSearchParams(search).get('next');
  const loginLink = next ? `/login?${new URLSearchParams({ next })}` : '/login';
  const [email, setEmail] = useState('');
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [resendAfter, setResendAfter] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!resendAfter) return;
    const timer = window.setTimeout(() => setResendAfter(0), Math.max(0, resendAfter - Date.now()));
    return () => window.clearTimeout(timer);
  }, [resendAfter]);

  function requestError(cause: unknown) {
    if (cause instanceof ApiError && cause.code === 'INVALID_CODE') {
      return ru ? 'Код неверный или больше не действует. При необходимости запросите новый.' : 'The code is invalid or expired. Request a new one if needed.';
    }
    if (cause instanceof ApiError && cause.status === 429) {
      return ru ? 'Слишком много запросов. Попробуйте позже.' : 'Too many requests. Try again later.';
    }
    if (cause instanceof ApiError && cause.code === 'MAIL_UNAVAILABLE') {
      return ru ? 'Отправка писем временно недоступна. Попробуйте позже.' : 'Email delivery is temporarily unavailable. Try again later.';
    }
    return ru ? 'Не удалось выполнить запрос. Попробуйте ещё раз.' : 'The request failed. Try again.';
  }

  async function requestCode() {
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/password-reset/code', { method: 'POST', body: JSON.stringify({ email }) });
      setResendAfter(Date.now() + 60_000);
      setStep('code');
    } catch (cause) { setError(requestError(cause)); }
    finally { setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (step === 'email') return requestCode();

    const form = new FormData(event.currentTarget);
    const password = String(form.get('password'));
    if (password !== form.get('confirmPassword')) {
      setError(ru ? 'Пароли не совпадают.' : 'The passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/password-reset', {
        method: 'POST', body: JSON.stringify({ email, code: form.get('code'), password }),
      });
      setStep('done');
    } catch (cause) { setError(requestError(cause)); }
    finally { setBusy(false); }
  }

  return <AuthLayout>
    {step === 'done' ? <section className="auth-card">
      <div className="auth-icon"><ShieldCheck/></div>
      <h1>{ru ? 'Пароль изменён' : 'Password changed'}</h1>
      <p role="status">{ru ? 'Теперь вы можете войти с новым паролем.' : 'You can now sign in with your new password.'}</p>
      <Link className="button wide large" to={loginLink}>{t('login')} <ArrowRight size={17}/></Link>
    </section> : <form className="auth-card" onSubmit={submit}>
      <h1>{ru ? 'Восстановление пароля' : 'Reset password'}</h1>
      <p>{step === 'email'
        ? (ru ? 'Укажите почту, которую использовали при регистрации.' : 'Enter the email address you signed up with.')
        : (ru ? `Если ${email} привязан к аккаунту, на него придёт код. Код действует 10 минут.` : `If ${email} is linked to an account, a code will be sent there. It expires in 10 minutes.`)}</p>
      {error && <div className="form-error" role="alert">{error}</div>}
      {step === 'email' ? <Field key="email" label={t('email')} name="email" type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} readOnly={busy} maxLength={320} required autoFocus/> : <>
        <Field key="code" label={ru ? 'Код из письма' : 'Email code'} name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoFocus/>
        <Field label={ru ? 'Новый пароль' : 'New password'} name="password" type="password" autoComplete="new-password" minLength={8} maxLength={200} required/>
        <Field label={ru ? 'Повторите пароль' : 'Confirm password'} name="confirmPassword" type="password" autoComplete="new-password" minLength={8} maxLength={200} required/>
        <div className="auth-actions">
          <button type="button" className="auth-link" disabled={busy || resendAfter !== 0} onClick={requestCode}>{ru ? 'Отправить код ещё раз' : 'Resend code'}</button>
          <button type="button" className="auth-link" disabled={busy} onClick={() => { setStep('email'); setError(''); }}>{ru ? 'Изменить почту' : 'Change email'}</button>
        </div>
      </>}
      <button className="button wide large" disabled={busy}>{busy ? t('loading') : step === 'email' ? (ru ? 'Получить код' : 'Send code') : (ru ? 'Сохранить пароль' : 'Save password')} <ArrowRight size={17}/></button>
      <div className="auth-actions auth-back"><Link className="auth-link" to={loginLink}>{ru ? 'Вернуться ко входу' : 'Back to sign in'}</Link></div>
    </form>}
  </AuthLayout>;
}

function Field(props: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const { label, ...input } = props;
  return <label className="field"><span>{label}</span><input {...input}/></label>;
}

function ProtectedRoute({ admin = false }: { admin?: boolean }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageLoading/>;
  if (!user) return <Navigate to={`/login?${new URLSearchParams({ next: location.pathname + location.search })}`} replace/>;
  if (admin && user.role !== 'ADMIN') return <Navigate to="/dashboard" replace/>;
  return <Outlet/>;
}

const dashboardNav = [
  { to: '/dashboard', key: 'overview', icon: LayoutDashboard, end: true },
  { to: '/dashboard/keys', key: 'keys', icon: KeyRound },
  { to: '/dashboard/usage', key: 'usageHistory', icon: BarChart3 },
  { to: '/dashboard/buy', key: 'buyKey', icon: ShoppingBag },
  { to: '/dashboard/orders', key: 'orders', icon: Package },
  { to: '/dashboard/profile', key: 'profile', icon: UserRound },
];

const adminNav = [
  { to: '/admin', key: 'overview', icon: LayoutDashboard, end: true },
  { to: '/admin/providers', key: 'providers', icon: Server },
  { to: '/admin/products', key: 'products', icon: ShoppingBag },
  { to: '/admin/users', key: 'users', icon: Users },
  { to: '/admin/orders', key: 'orders', icon: Package },
  { to: '/admin/monitoring', key: 'monitoring', icon: BarChart3 },
];

function AppShell({ admin = false }: { admin?: boolean }) {
  const { pathname } = useLocation();
  const { user, logout } = useAuth();
  const { t, locale } = usePreferences();
  const navigate = useNavigate();
  const [mobile, setMobile] = useState(false);
  const nav = admin ? adminNav : dashboardNav;
  return <div className="app-shell">
    <aside id="app-sidebar" className={mobile ? 'sidebar open' : 'sidebar'}>
      <div className="sidebar-head"><Brand/><button className="mobile-close" aria-label={locale === 'ru' ? 'Закрыть меню' : 'Close menu'} onClick={() => setMobile(false)}><X/></button></div>
      <div className="account-chip"><span>{user?.name?.[0]?.toUpperCase() ?? user?.email[0]?.toUpperCase()}</span><div><b>{user?.name ?? user?.email}</b><small>{admin ? t('admin') : user?.email}</small></div></div>
      <nav>{nav.map(({ to, key, icon: Icon, end }) => <NavLink key={to} to={to} end={end} onClick={() => setMobile(false)}><Icon size={18}/>{t(key)}</NavLink>)}</nav>
      {!admin && <nav className="sidebar-chat" aria-label={t('modelChat')}><NavLink className="sidebar-chat-link" to="/dashboard/chat" onClick={() => setMobile(false)}><ChatIcon size={19}/>{t('modelChat')}</NavLink></nav>}
      <div className="sidebar-foot">
        <a href={supportTelegram.href} target="_blank" rel="noopener noreferrer"><MessageCircle size={17}/>{locale === 'ru' ? 'Помощь' : 'Help'} · {supportTelegram.handle}</a>
        {user?.role === 'ADMIN' && <Link className="admin-switch" to={admin ? '/dashboard' : '/admin'}>{admin ? <LayoutDashboard size={17}/> : <ShieldCheck size={17}/>} {admin ? t('dashboard') : t('admin')}</Link>}
        <button onClick={() => { void logout().then(() => navigate('/')); }}><LogOut size={17}/>{t('logout')}</button>
      </div>
    </aside>
    <button className="sidebar-backdrop" data-open={mobile} tabIndex={-1} aria-hidden="true" onClick={() => setMobile(false)}/>
    <div className="app-main">
      <header className="app-header"><button className="mobile-menu" aria-label={t('openMenu')} aria-controls="app-sidebar" aria-expanded={mobile} onClick={() => setMobile(true)}><Menu/></button><div className="app-header-spacer"/><PreferenceControls/></header>
      <main key={pathname} className="app-content"><Outlet/></main>
    </div>
  </div>;
}

function PageTitle({ eyebrow, title, action }: { eyebrow?: string; title: string; action?: ReactNode }) {
  return <div className="page-title"><div>{eyebrow && <span>{eyebrow}</span>}<h1>{title}</h1></div>{action}</div>;
}

function Loading() { const { t } = usePreferences(); return <div className="loading"><RefreshCw className="spin"/>{t('loading')}</div>; }
function FullPageLoading() { return <div className="full-loading"><Brand/><RefreshCw className="spin"/></div>; }
function ErrorState({ message, retry }: { message: string; retry?: () => void }) { const { t } = usePreferences(); return <div className="error-state"><b>{t('error')}</b><p>{message}</p>{retry && <button className="button small ghost" onClick={retry}>{t('retry')}</button>}</div>; }

function formatDate(value: string | null, locale: Locale) {
  return value ? new Intl.DateTimeFormat(locale === 'ru' ? 'ru-RU' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
}

function StatusPill({ status, topUp = false }: { status: string; topUp?: boolean }) {
  const { t, locale } = usePreferences();
  const labels: Record<string, string> = locale === 'ru'
    ? { PENDING: 'Ожидает оплаты', REVIEW: 'Проверка платежа', REJECTED: 'Перевод не зачислен', FULFILLED: 'Выполнен', EXPIRED: 'Срок истёк', FAILED: 'Не завершён', REFUNDED: 'Возвращён', ACTIVE: 'Активен', PAUSED: 'Приостановлен', EXHAUSTED: 'Баланс исчерпан' }
    : { PENDING: 'Awaiting payment', REVIEW: 'Payment review', REJECTED: 'Transfer not credited', FULFILLED: 'Completed', EXPIRED: 'Expired', FAILED: 'Incomplete', REFUNDED: 'Refunded', ACTIVE: 'Active', PAUSED: 'Paused', EXHAUSTED: 'Balance exhausted' };
  return <span className={`status-pill ${status.toLowerCase()}`}><i/>{status === 'PAID' ? t(topUp ? 'paidAwaitingTopUp' : 'paidAwaitingKey') : labels[status] ?? status}</span>;
}

function orderDisplayStatus(order: Order): string {
  if (!cryptoPayments) return order.status;
  const payment = String(order.metadata.tonPaymentStatus ?? '');
  return ['REVIEW', 'REJECTED'].includes(payment) && !['PAID', 'FULFILLED', 'REFUNDED'].includes(order.status) ? payment : order.status;
}

function DashboardOverview() {
  const { t, locale } = usePreferences();
  const keys = useRemote(() => api<{ keys: CustomerKeySummary[] }>('/api/keys/summary'), []);
  const orders = useRemote(() => api<{ orders: Order[] }>('/api/orders'), []);
  const exchange = useRemote(() => api<{ rates: PriceRates | null }>('/api/price-rates'));
  const active = keys.data?.keys.filter((key) => key.status === 'ACTIVE') ?? [];
  const remaining = active.reduce((sum, key) => sum + Math.max(0, Number(key.creditsTotal) - Number(key.creditsUsed)), 0);
  return <>
    <PageTitle eyebrow="Ksapi / API" title={t('overview')} action={<Link className="button" to="/dashboard/buy"><Plus size={17}/>{t('buyKey')}</Link>}/>
    <div className="stat-grid">
      <StatCard icon={KeyRound} label={t('activeKeys')} value={keys.loading || keys.error ? '—' : String(active.length)} accent="violet"/>
      <StatCard icon={Wallet} label={t('remainingCredit')} value={keys.loading || keys.error ? '—' : money(remaining, locale, 'USD', 4)} accent="green" detail={!keys.loading && !keys.error && <PriceCurrencies usd={remaining} rates={exchange.data?.rates ?? null} loading={exchange.loading}/>}/>
      <StatCard icon={Package} label={t('orders')} value={orders.loading || orders.error ? '—' : String(orders.data?.orders.length ?? 0)} accent="blue"/>
    </div>
    <section className="panel"><div className="panel-head"><h2>{t('keys')}</h2><Link to="/dashboard/keys">{t('keys')} <ArrowRight size={15}/></Link></div>
      {keys.loading ? <Loading/> : keys.error ? <ErrorState message={keys.error} retry={keys.reload}/> : active.length === 0 ? <EmptyState icon={KeyRound} text={t('buyKey')} to="/dashboard/buy"/> : <div className="key-mini-grid">{active.slice(0,3).map((key) => <div className="key-mini" key={key.id}><span><KeyRound/></span><div><b>{key.label}</b><code>{key.keyHint}</code></div><UsageBar used={Number(key.creditsUsed)} total={Number(key.creditsTotal)}/></div>)}</div>}
    </section>
    <section className="panel"><div className="panel-head"><h2>{t('recentOrders')}</h2><Link to="/dashboard/orders">{t('orders')} <ArrowRight size={15}/></Link></div>
      {orders.loading ? <Loading/> : orders.error ? <ErrorState message={orders.error} retry={orders.reload}/> : <DataTable headers={[t('order'), t('amount'), t('status'), t('created')]} rows={(orders.data?.orders.slice(0,5) ?? []).map((order) => [
        <Link to={`/dashboard/orders/${order.id}`}>{order.topUpKeyId ? `${t('topUp')} · ${order.productName}` : order.productName}</Link>,
        order.amount && order.currency ? money(order.amount, locale, order.currency) : '—', <StatusPill status={orderDisplayStatus(order)} topUp={!!order.topUpKeyId}/>, formatDate(order.createdAt, locale),
      ])}/>}
    </section>
  </>;
}

function StatCard({ icon: Icon, label, value, accent, detail }: { icon: typeof KeyRound; label: string; value: string; accent: string; detail?: ReactNode }) {
  return <article className="stat-card"><span className={`stat-icon ${accent}`}><Icon/></span><div><p>{label}</p><strong>{value}</strong>{detail}</div></article>;
}

function UsageBar({ used, total }: { used: number; total: number }) {
  const percent = total > 0 ? Math.min(100, used / total * 100) : 0;
  return <div className="usage-bar" title={`${percent.toFixed(1)}%`}><i style={{ width: `${percent}%` }}/></div>;
}

function EmptyState({ icon: Icon, text, to }: { icon: typeof KeyRound; text: string; to: string }) {
  return <div className="empty-state"><Icon/><p>{text}</p><Link className="button small" to={to}>{text}</Link></div>;
}

function DataTable({ headers, rows, detail }: { headers: string[]; rows: ReactNode[][]; detail?: { index: number; content: ReactNode } }) {
  return <div className="table-scroll"><table><thead><tr>{headers.map((header, index) => <th key={index}>{header}</th>)}</tr></thead><tbody>{rows.length ? rows.map((row, index) => <Fragment key={index}>
    <tr>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>
    {detail?.index === index && <tr className="admin-detail-row"><td colSpan={headers.length}>{detail.content}</td></tr>}
  </Fragment>) : <tr><td colSpan={headers.length}>—</td></tr>}</tbody></table></div>;
}

function TopUpLink({ apiKey }: { apiKey: CustomerKeySummary }) {
  const { t } = usePreferences();
  if (!apiKey.topUpProductIds?.length) return null;
  return <Link className="button small ghost" to={`/dashboard/buy?${new URLSearchParams({ key: apiKey.id })}`}><Plus size={15}/>{t('topUp')}</Link>;
}

function KeysPage() {
  const { t, locale } = usePreferences();
  const exchange = useRemote(() => api<{ rates: PriceRates | null }>('/api/price-rates'));
  const remote = useRemote(() => api<{ keys: CustomerKeySummary[] }>('/api/keys/summary'), []);
  const [action, setAction] = useState<{ key: CustomerKeySummary; type: 'reveal' | 'rotate' } | null>(null);
  const [secret, setSecret] = useState('');
  const [keyError, setKeyError] = useState('');
  async function secretAction(password: string) {
    if (!action) return;
    const result = await api<{ apiKey: string }>(`/api/keys/${action.key.id}/${action.type}`, { method: 'POST', body: JSON.stringify({ password }) });
    setSecret(result.apiKey); setAction(null); await remote.reload();
  }
  async function revokeKey(key: CustomerKeySummary) {
    if (!confirm(t('revoke'))) return;
    setKeyError('');
    try {
      await api(`/api/keys/${key.id}/revoke`, { method: 'POST' });
      await remote.reload();
    } catch (cause) {
      setKeyError(cause instanceof ApiError && cause.code === 'KEY_TOP_UP_PENDING'
        ? (locale === 'ru' ? 'Дождитесь завершения пополнения, затем отзовите ключ.' : 'Wait for the top-up to finish before revoking this key.')
        : cause instanceof Error ? cause.message : String(cause));
    }
  }
  return <>
    <PageTitle eyebrow="API / Keys" title={t('keys')} action={<Link className="button" to="/dashboard/buy"><Plus size={17}/>{t('buyKey')}</Link>}/>
    {keyError && <div className="form-error" role="alert">{keyError}</div>}
    {secret && <div className="secret-banner"><div><ShieldCheck/><span><b>API key</b><code>{secret}</code></span></div><CopyButton value={secret}/><button className="icon-button" onClick={() => setSecret('')}><X/></button></div>}
    {remote.loading ? <Loading/> : remote.error ? <ErrorState message={remote.error} retry={remote.reload}/> : <div className="key-grid">{remote.data?.keys.map((key) => {
      const total = Number(key.creditsTotal), used = Number(key.creditsUsed);
      return <article className="api-key-card" key={key.id}><div className="api-key-top"><span className="key-logo"><KeyRound/></span><div><h3>{key.label}</h3></div><StatusPill status={key.status}/></div>
        {key.trialKey && <p className="form-hint">{locale === 'ru' ? 'Бесплатный пробный ключ · без пополнения' : 'Free trial key · no top-ups'}</p>}
        <code className="key-hint">{key.keyHint}</code><UsageBar used={used} total={total}/><div className="usage-label"><span>{t('used')} {money(used, locale, 'USD', 4)}</span><b>{money(Math.max(0,total-used), locale, 'USD', 4)}</b></div>
        <PriceCurrencies usd={Math.max(0, total-used)} rates={exchange.data?.rates ?? null} loading={exchange.loading}/>
        {Number(key.reservedCredits) > 0 && <p className="form-hint">{locale === 'ru' ? 'В работе: ' : 'Reserved: '}{money(key.reservedCredits, locale, 'USD', 4)} · {locale === 'ru' ? 'Доступно: ' : 'Available: '}{money(Math.max(0, total - used - Number(key.reservedCredits)), locale, 'USD', 4)}</p>}
        <dl><div><dt>{locale === 'ru' ? 'Срок действия' : 'Validity'}</dt><dd>{key.expiresAt ? formatDate(key.expiresAt, locale) : t('noExpiry')}</dd></div><div><dt>{t('concurrentModelRequests')}</dt><dd>{key.concurrencyLimit}</dd></div></dl>
        <div className="card-actions">
          <Link className="button small" to={`/dashboard/keys/${key.id}/setup`}><TerminalSquare size={15}/>{t('connectKey')}</Link>
          <TopUpLink apiKey={key}/>
          <Link className="button small ghost" to={`/dashboard/usage?key=${key.id}`}><BarChart3 size={15}/>{t('usageHistory')}</Link>
          <button className="button small ghost" onClick={() => setAction({ key, type: 'reveal' })}><Eye size={15}/>{t('reveal')}</button>
          <button className="button small ghost" onClick={() => setAction({ key, type: 'rotate' })}><RefreshCw size={15}/>{t('rotate')}</button>
          {key.status !== 'REVOKED' && <button className="icon-button danger" title={t('revoke')} onClick={() => void revokeKey(key)}><X size={16}/></button>}
        </div>
      </article>;
    })}</div>}
    {action && <PasswordModal title={t(action.type)} close={() => setAction(null)} submit={secretAction}/>}
  </>;
}

function PasswordModal({ title, close, submit }: { title: string; close: () => void; submit: (password: string) => Promise<void> }) {
  const { t } = usePreferences(); const [error,setError] = useState(''); const [busy,setBusy]=useState(false);
  return <div className="modal-backdrop"><form className="modal" onSubmit={async (event) => { event.preventDefault(); setBusy(true); setError(''); const password=String(new FormData(event.currentTarget).get('password')); try { await submit(password); } catch(cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); } }}><button type="button" className="modal-close" onClick={close}><X/></button><LockKeyhole/><h2>{title}</h2><p>{t('password')}</p>{error && <div className="form-error">{error}</div>}<Field label={t('password')} name="password" type="password" autoFocus required/><button className="button wide" disabled={busy}>{busy?t('loading'):title}</button></form></div>;
}

function KeySetupPage() {
  const { id } = useParams();
  const { t, locale } = usePreferences();
  const ru = locale === 'ru';
  const remote = useRemote(async () => {
    if (!id) return null;
    try { return await api<{ key: CustomerKey }>(`/api/keys/${encodeURIComponent(id)}/catalog`); }
    catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) return null;
      throw cause;
    }
  }, [id]);
  if (remote.loading) return <Loading/>;
  if (remote.error) return <ErrorState message={remote.error} retry={remote.reload}/>;
  const key = remote.data?.key.id === id ? remote.data?.key : undefined;
  if (!key) return <ErrorState message={ru ? 'Ключ не найден' : 'Key not found'}/>;
  return <>
    <PageTitle title={`${t('connectKey')} · ${key.label}`} action={<Link className="button ghost" to="/dashboard/keys">{t('keys')}</Link>}/>
    {key.status !== 'ACTIVE' || key.models.length === 0
      ? <section className="panel"><p>{ru ? 'Сейчас для ключа нет доступных моделей.' : 'This key has no available models right now.'}</p><button className="button ghost" type="button" onClick={() => void remote.reload()}>{t('retry')}</button></section>
      : <Suspense fallback={<Loading/>}><ClientSetup models={key.modelOptions} allowExamples={false}/></Suspense>}
  </>;
}

interface UsageEntry {
  id: string;
  requestId: string;
  endpoint: string;
  model: string | null;
  inputTokens: string;
  cachedInputTokens: string;
  cacheWrite5mTokens: string;
  cacheWrite1hTokens: string;
  outputTokens: string;
  imageCount: number;
  videoSeconds: number;
  cost: string;
  status: 'STARTED' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  errorCode: string | null;
  startedAt: string;
}

function UsageTable({ keyId, before, refreshBalance }: { keyId: string; before: string | null; refreshBalance: () => Promise<void> }) {
  const { t, locale } = usePreferences();
  const ru = locale === 'ru';
  const query = before ? `?${new URLSearchParams({ before })}` : '';
  const remote = useRemote(() => api<{ usage: UsageEntry[]; nextCursor: string | null }>(`/api/keys/${keyId}/usage${query}`), [keyId, query]);
  if (remote.loading) return <Loading/>;
  if (remote.error) return <ErrorState message={remote.error} retry={remote.reload}/>;
  const entries = remote.data?.usage ?? [];
  const next = remote.data?.nextCursor;
  const statuses = ru ? { STARTED: 'В работе', SUCCEEDED: 'Завершён', FAILED: 'Ошибка', CANCELLED: 'Прерван' }
    : { STARTED: 'Running', SUCCEEDED: 'Complete', FAILED: 'Failed', CANCELLED: 'Cancelled' };
  const count = new Intl.NumberFormat(locale);
  return <>
    {entries.length ? <div className="table-scroll"><table className="usage-history-table">
      <thead><tr>{(ru ? ['Время и запрос', 'Модель', 'Вход', 'Из кэша', 'Ответ', 'Списано', 'Статус'] : ['Time and request', 'Model', 'Input', 'Cached', 'Output', 'Charged', 'Status']).map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{entries.map((entry) => <tr key={entry.id}>
        <td><span>{formatDate(entry.startedAt, locale)}</span><code title={entry.requestId}>{entry.requestId.slice(0, 8)} · {entry.endpoint}</code></td>
        <td><code>{entry.model ?? '—'}</code></td>
        <td>{count.format(BigInt(entry.inputTokens))}</td><td>{count.format(BigInt(entry.cachedInputTokens))}
          {(entry.cacheWrite5mTokens !== '0' || entry.cacheWrite1hTokens !== '0') && <span>{ru ? 'Записано' : 'Written'}: {count.format(BigInt(entry.cacheWrite5mTokens) + BigInt(entry.cacheWrite1hTokens))}</span>}
        </td>
        <td>{entry.videoSeconds > 0 ? `${count.format(entry.videoSeconds)} ${ru ? 'с видео' : 'video seconds'}` : entry.imageCount > 0 ? `${count.format(entry.imageCount)} ${ru ? 'изобр.' : 'images'}` : count.format(BigInt(entry.outputTokens))}</td>
        <td>{entry.status === 'STARTED' ? '—' : money(entry.cost, locale, 'USD', 8)}</td>
        <td>{statuses[entry.status]}{entry.errorCode && <code>{entry.errorCode}</code>}</td>
      </tr>)}</tbody>
    </table></div> : <p className="store-muted">{ru ? 'В этой выборке пока нет запросов.' : 'No requests on this page yet.'}</p>}
    <div className="card-actions usage-pagination">
      <button className="button small ghost" type="button" onClick={() => void Promise.all([remote.reload(), refreshBalance()])}><RefreshCw size={15}/>{t('refresh')}</button>
      {before && <Link className="button small ghost" to={`/dashboard/usage?${new URLSearchParams({ key: keyId })}`}>{ru ? 'К новым запросам' : 'Newest requests'}</Link>}
      {next && <Link className="button small ghost" to={`/dashboard/usage?${new URLSearchParams({ key: keyId, before: next })}`}>{ru ? 'Более ранние' : 'Older requests'}<ArrowRight size={15}/></Link>}
    </div>
  </>;
}

function UsagePage() {
  const { t, locale } = usePreferences();
  const exchange = useRemote(() => api<{ rates: PriceRates | null }>('/api/price-rates'));
  const ru = locale === 'ru';
  const navigate = useNavigate();
  const { search } = useLocation();
  const selection = new URLSearchParams(search);
  const remote = useRemote(() => api<{ keys: CustomerKeySummary[] }>('/api/keys/summary'));
  const key = remote.data?.keys.find((item) => item.id === selection.get('key')) ?? remote.data?.keys[0];
  const before = key?.id === selection.get('key') ? selection.get('before') : null;
  return <>
    <PageTitle title={ru ? 'Расход по ключу' : 'Usage by key'} action={<Link className="button ghost" to="/dashboard/keys"><KeyRound size={16}/>{t('keys')}</Link>}/>
    {remote.loading && !remote.data ? <Loading/> : remote.error ? <ErrorState message={remote.error} retry={remote.reload}/> : key ? <section className="panel">
      <div className="usage-heading">
        <label className="field"><span>{t('apiKey')}</span><select value={key.id} onChange={(event) => navigate(`/dashboard/usage?${new URLSearchParams({ key: event.target.value })}`)}>
          {remote.data?.keys.map((item) => <option key={item.id} value={item.id}>{item.label} · {item.keyHint}</option>)}
        </select></label>
        <div><span>{t('remainingCredit')}</span><strong>{money(Math.max(0, Number(key.creditsTotal) - Number(key.creditsUsed)), locale, 'USD', 8)}</strong><PriceCurrencies usd={Math.max(0, Number(key.creditsTotal) - Number(key.creditsUsed))} rates={exchange.data?.rates ?? null} loading={exchange.loading}/></div>
        <TopUpLink apiKey={key}/>
      </div>
      <UsageTable key={`${key.id}/${before ?? ''}`} keyId={key.id} before={before} refreshBalance={remote.reload}/>
    </section> : <EmptyState icon={BarChart3} text={t('buyKey')} to="/dashboard/buy"/>}
  </>;
}

function BuyPage() {
  const { t, locale } = usePreferences();
  const ru = locale === 'ru';
  const navigate = useNavigate();
  const { search } = useLocation();
  const selection = new URLSearchParams(search);
  const topUpKeyId = selection.get('key');
  const toppingUp = topUpKeyId !== null;
  const catalog = useRemote(() => api<StoreCatalog>('/api/products'));
  const exchange = useRemote(() => api<{ rates: PriceRates | null }>('/api/price-rates'));
  const keys = useRemote(() => toppingUp ? api<{ keys: CustomerKeySummary[] }>('/api/keys/summary') : Promise.resolve({ keys: [] }), [toppingUp]);
  const key = keys.data?.keys.find((item) => item.id === topUpKeyId);
  const products = (catalog.data?.products ?? []).filter((item) => !toppingUp || key?.topUpProductIds?.includes(item.id));
  const testMethods = catalog.data?.testPaymentMethods ?? ['mock'];
  const enabledMethods = (catalog.data?.paymentMethods ?? []).filter((item) => (cryptoPayments || item === 'robokassa' || item === 'mock') && (!toppingUp || testMethods.includes(item) === key?.testKey));
  const supportsCurrency = (method: PaymentMethod, currency: PaymentCurrency) => method === 'mock'
    || (currency === 'RUB' ? method === 'robokassa' : cryptoPayments && ['nowpayments', 'ton'].includes(method));
  const enabledCurrencies = (catalog.data?.paymentCurrencies ?? []).filter(currency => enabledMethods.some(method => supportsCurrency(method, currency)));
  const currencies: PaymentCurrency[] = [...new Set<PaymentCurrency>([...enabledCurrencies, 'RUB'])];
  const sbpAvailable = enabledMethods.includes('robokassa') && enabledCurrencies.includes('RUB');
  const [chosenCurrency, setChosenCurrency] = useState<PaymentCurrency>();
  const preferredCurrency = 'RUB';
  const currency = chosenCurrency && currencies.includes(chosenCurrency) ? chosenCurrency
    : enabledCurrencies.includes(preferredCurrency) ? preferredCurrency : enabledCurrencies[0] ?? 'RUB';
  const methods = enabledMethods.filter(method => supportsCurrency(method, currency));
  const [chosenMethod, setChosenMethod] = useState<PaymentMethod>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const product = products.find((item) => item.id === selection.get('product'))
    ?? products.find((item) => toppingUp || item.inventory > 0) ?? products[0];
  const available = product && (toppingUp || product.inventory > 0);
  const method = chosenMethod && methods.includes(chosenMethod) ? chosenMethod : methods.find(item => item !== 'mock') ?? methods[0];
  const rate = Number(exchange.data?.rates?.usdToRub);
  const rubRate = !exchange.error && Number.isFinite(rate) && rate > 0 ? rate : null;
  const needsRate = currency === 'RUB' && rubRate === null;
  const paymentAmount = (usd: string) => currency === 'RUB'
    ? rubRate === null ? '—' : `≈ ${money(Number(usd) * rubRate, locale, 'RUB')}`
    : money(usd, locale);
  const [offerAccepted, setOfferAccepted] = useState(false);
  useEffect(() => { setOfferAccepted(false); }, [product?.id, topUpKeyId, method, currency]);

  async function purchase() {
    if (!product || !available || !method || busy || needsRate || !offerAccepted || (toppingUp && !key)) return;
    setBusy(true);
    setError('');
    try {
      const { order } = await api<{ order: Order }>('/api/orders', {
        method: 'POST', body: JSON.stringify({ productId: product.id, paymentProvider: method, paymentCurrency: currency,
          topUpKeyId: key?.id, offerAccepted, offerVersion: offerDocument.version }),
      });
      if (method !== 'robokassa' && order.checkoutUrl && new URL(order.checkoutUrl, window.location.origin).origin !== window.location.origin) {
        window.location.assign(order.checkoutUrl);
      } else navigate(`/dashboard/orders/${order.id}`);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'NO_UPSTREAM_CAPACITY') {
        setError(toppingUp
          ? (ru ? 'Для этой суммы сейчас нет свободной ёмкости. Выберите меньшую сумму или попробуйте позже.' : 'Capacity is temporarily unavailable for this amount. Choose a smaller amount or try again later.')
          : (ru ? 'Свободные места закончились. Обновите наличие.' : 'This package just sold out. Refresh availability.'));
      } else if (cause instanceof ApiError && cause.code === 'EXCHANGE_RATE_UNAVAILABLE') {
        setError(ru ? 'Курс USD / ₽ недоступен. Повторите позже.' : 'The USD / RUB rate is unavailable. Try again later.');
      } else if (cause instanceof ApiError && cause.code === 'PAYMENT_PROVIDER_ERROR') {
        setError(ru ? 'Платёжная система не смогла выставить счёт. Попробуйте ещё раз позже.' : 'The payment processor could not create an invoice. Please try again later.');
      } else if (cryptoPayments && cause instanceof ApiError && cause.code === 'TON_INVOICES_BUSY') {
        setError(ru ? 'Все уникальные суммы для этого пакета сейчас заняты. Попробуйте позже или выберите другой пакет.' : 'All unique payment amounts for this package are in use. Try later or choose another package.');
      } else if (cause instanceof ApiError && cause.code === 'PAYMENT_PROVIDER_UNAVAILABLE') {
        setError(ru ? 'Платёжная система временно недоступна. Счёт не получен — попробуйте позже.' : 'The payment processor is temporarily unavailable. No invoice was received — please try again later.');
      } else setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setBusy(false); setOfferAccepted(false); }
  }

  return <><PageTitle title={t(toppingUp ? 'topUp' : 'buyKey')} eyebrow={key ? `${key.label} · ${key.keyHint}` : undefined}/>
    {catalog.loading || (toppingUp && keys.loading) ? <Loading/> : catalog.error ? <ErrorState message={catalog.error} retry={catalog.reload}/>
      : toppingUp && keys.error ? <ErrorState message={keys.error} retry={keys.reload}/>
      : products.length === 0 ? <section className="panel"><p>{toppingUp
        ? (ru ? 'Сейчас для этого ключа нет доступных пакетов пополнения.' : 'There are no top-up packages available for this key.')
        : (ru ? 'Пакеты пока не опубликованы.' : 'Packages have not been published yet.')}</p>
        {toppingUp && <Link className="button ghost" to="/dashboard/usage">{t('usageHistory')}</Link>}</section>
      : <><div className="checkout-intro"><div><span className="checkout-kicker">{ru ? 'ВАШ СЛЕДУЮЩИЙ ШАГ' : 'YOUR NEXT STEP'}</span>
        <h2>{ru ? 'Баланс вашего API-ключа' : 'Your API key balance'}</h2>
        <p>{ru ? 'Выберите сумму, оплатите и подключите ключ к любимому приложению.' : 'Choose an amount, pay and connect your key to your favourite app.'}</p></div>
        <span className="checkout-token" aria-hidden="true">$</span></div>
      <div className="checkout-layout">
      <div>
      {currencies.length > 1 && <section className="panel checkout-currency"><h2>{ru ? 'Валюта оплаты' : 'Payment currency'}</h2>
        <div className="segmented" role="group" aria-label={ru ? 'Валюта оплаты' : 'Payment currency'}>
          {currencies.map(value => <button key={value} type="button" className={currency === value ? 'active' : ''}
            aria-pressed={currency === value} disabled={busy || !currencies.includes(value)} onClick={() => { setChosenCurrency(value); setError(''); }}>
            {value === 'RUB' ? (ru ? '₽ · Рубли' : '₽ · RUB') : value}
          </button>)}
        </div>
      </section>}
      <div className="selectable-products">{products.map((item) => <button type="button" key={item.id} className={product?.id === item.id ? 'selected' : ''} disabled={busy}
        aria-pressed={item.id === product?.id} onClick={() => {
          setError('');
          selection.set('product', item.id);
          navigate(`/dashboard/buy?${selection}`, { replace: true });
        }}>
        <span><Package/>{toppingUp ? (ru ? 'Пополнение' : 'Top-up') : item.inventory > 0 ? (ru ? 'Доступен' : 'Available') : (ru ? 'Нет мест' : 'Unavailable')}</span>
        <b>{item.name}</b><strong>{paymentAmount(item.retailPrice)}</strong>
        {currency === 'RUB' && <small>{ru ? 'На баланс: ' : 'Balance credit: '}{money(item.retailPrice, locale)}</small>}
        {cryptoPayments && currency !== 'RUB' && rubRate !== null && <small>≈ {money(Number(item.retailPrice) * rubRate, locale, 'RUB')}</small>}
      </button>)}</div>
      <section className="panel payment-panel"><h2>{t('paymentMethod')}</h2>
        <div className="payment-options">
          <button type="button" className={method === 'robokassa' ? 'selected' : ''} disabled={busy || !sbpAvailable}
            aria-pressed={method === 'robokassa'} onClick={() => { setChosenCurrency('RUB'); setChosenMethod('robokassa'); setError(''); }}>
            <CreditCard/><span><b>{ru ? 'Оплатить через СБП' : 'Pay via SBP'}</b>
              <small>{sbpAvailable ? (ru ? '₽ · приложение вашего банка' : 'RUB · your banking app')
                : (ru ? 'Скоро · подключаем оплату в рублях' : 'Coming soon · RUB payments')}</small></span><i/>
          </button>
        {methods.filter(item => item !== 'robokassa').map((item) => <button type="button" className={method === item ? 'selected' : ''} disabled={busy} aria-pressed={method === item} onClick={() => { setChosenMethod(item); setError(''); }} key={item}>
          {cryptoPayments && ['nowpayments', 'ton'].includes(item) ? <Wallet/> : <Zap/>}<span>
            <b>{cryptoPayments && ['nowpayments', 'ton'].includes(item) ? 'USDT' : `${currency === 'RUB' ? (ru ? 'Рубли' : 'RUB') : currency} · ${t('testPayment')}`}</b>
            <small>{cryptoPayments && ['nowpayments', 'ton'].includes(item) ? 'USDT · TON' : (ru ? 'Без списания денег' : 'No money is charged')}</small>
          </span><i/>
        </button>)}</div>
        {!sbpAvailable && !method && <p className="store-muted" role="status">{ru ? 'Оплата через СБП временно недоступна.' : 'SBP is temporarily unavailable.'}</p>}
      </section></div>
      {product && <aside className="order-summary"><h2>{product.name}</h2>
        {toppingUp ? <p>{ru ? 'Вся сумма поступит на баланс выбранного ключа. Продолжайте пользоваться теми же настройками.' : 'The full payment goes to the selected key balance. Keep using the same client settings.'}</p>
        : <><dl><div><dt>{ru ? 'Срок действия' : 'Validity'}</dt><dd>{product.durationDays ? `${product.durationDays} ${t('days')}` : t('noExpiry')}</dd></div>
          <div><dt>{t('concurrentModelRequests')}</dt><dd>{product.concurrencyLimit}</dd></div>
        </dl>
        <p>{ru ? 'Разовая оплата. Вся сумма поступит на баланс нового ключа.' : 'One-time payment. The full amount goes to the new key balance.'}</p></>}
        <div className="summary-total"><span>{ru ? 'К оплате' : 'Amount to pay'}</span><strong>{paymentAmount(product.retailPrice)}</strong></div>
        {cryptoPayments && currency !== 'RUB' && <PriceCurrencies usd={product.retailPrice} rates={exchange.data?.rates ?? null} loading={exchange.loading}/>}
        <div className="summary-credit"><span>{ru ? 'На баланс ключа' : 'Key balance credit'}</span><b>{money(product.retailPrice, locale)}</b></div>
        {currency === 'RUB' && (needsRate ? <div className="checkout-rate-error" role="status">
          <p>{exchange.loading ? (ru ? 'Загружаем курс USD / ₽…' : 'Loading the USD / RUB rate…')
            : (ru ? 'Курс USD / ₽ недоступен. Обновите курс.' : 'The USD / RUB rate is unavailable. Refresh the rate.')}</p>
        </div> : <p>{ru ? 'Показана ориентировочная сумма. Точные сумма в рублях и курс фиксируются при создании счёта. Баланс зачисляется в USD.' : 'This is an indicative amount. The exact RUB amount and exchange rate are locked when the invoice is created. Your balance is credited in USD.'}</p>)}
        {currency === 'RUB' && <button className="button small ghost checkout-rate-refresh" type="button" disabled={busy || exchange.loading} onClick={() => { setError(''); void exchange.reload(); }}><RefreshCw size={15}/>{ru ? 'Обновить курс' : 'Refresh rate'}</button>}
        {method === 'mock' && <div className="info-box"><p>{ru ? 'Тестовый заказ: деньги не списываются. Ключ или пополнение выдаются после тестового подтверждения.' : 'Test order: no money is charged. The key or balance credit is issued after test confirmation.'}</p></div>}
        {method === 'robokassa' && <p>{testMethods.includes(method)
          ? (ru ? 'При тестовой оплате реальные деньги не списываются. Тестовый ключ не работает в продакшене.' : 'No real money is charged for test payments. Test keys do not work in production.')
          : (ru ? 'Проверьте сумму в счёте, затем перейдите к оплате через СБП.' : 'Review your invoice total, then continue to SBP payment.')}</p>}
        {cryptoPayments && method && ['nowpayments', 'ton'].includes(method) && <p>{ru ? 'Отправьте USDT в сети TON. Адрес и точная сумма будут в счёте. Комиссия сети оплачивается отдельно.' : 'Send USDT on the TON network. The invoice provides the address and exact amount. Network fees are separate.'}</p>}
        <div className="registration-consent checkout-offer">
          <input id="checkout-offer" type="checkbox" required checked={offerAccepted} disabled={busy}
            onChange={event => setOfferAccepted(event.target.checked)} aria-labelledby="checkout-offer-label"/>
          <a id="checkout-offer-label" href="/offer" target="_blank" rel="noopener noreferrer" className="auth-link">
            {ru ? 'Я принимаю публичную оферту' : 'I accept the public offer'}
          </a>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
        {!available ? <button className="button wide ghost" type="button" onClick={() => void catalog.reload()}><RefreshCw size={16}/>{ru ? 'Проверить наличие' : 'Refresh availability'}</button>
          : <button className="button wide large" type="button" disabled={busy || !method || needsRate || !offerAccepted} onClick={() => void purchase()}>{busy ? t('loading') : method === 'mock' ? (ru ? 'Создать тестовый счёт' : 'Create test invoice') : currency === 'RUB' ? (ru ? 'Перейти к счёту' : 'Review invoice') : t('continuePayment')}<ArrowRight size={17}/></button>}
      </aside>}
    </div></>}
  </>;
}

function OrdersPage() {
  const { t, locale } = usePreferences();
  const remote = useRemote(() => api<{ orders: Order[] }>('/api/orders'), []);
  return <>
    <PageTitle title={t('orders')}/>
    {cryptoPayments && <AdminPayments onChange={remote.reload}/>}
    {remote.loading ? <Loading/> : remote.error ? <ErrorState message={remote.error} retry={remote.reload}/> : <section className="panel">
      <DataTable headers={[t('order'), t('paymentMethod'), t('amount'), t('status'), t('created')]} rows={(remote.data?.orders ?? []).map((order) => [
        <Link to={`/dashboard/orders/${order.id}`}>{order.topUpKeyId ? `${t('topUp')} · ${order.productName}` : order.productName}</Link>,
        paymentMethodLabel(order.paymentProvider, locale), order.amount && order.currency ? money(order.amount, locale, order.currency) : '—',
        <StatusPill status={orderDisplayStatus(order)} topUp={!!order.topUpKeyId}/>, formatDate(order.createdAt, locale),
      ])}/>
    </section>}
  </>;
}

function OrderPage() {
  const { id } = useParams();
  const { t, locale } = usePreferences();
  const remote = useRemote(() => api<{ order: Order }>(`/api/orders/${id}`), [id]);
  const [actionError, setActionError] = useState('');
  const order = remote.data?.order.id === id ? remote.data?.order : undefined;
  const refresh = order?.status === 'PENDING' || order?.status === 'PAID'
    || ((order?.paymentProvider === 'robokassa' || (cryptoPayments && order?.paymentProvider === 'ton')) && ['EXPIRED', 'FAILED'].includes(order?.status ?? ''));
  const { reload } = remote;
  useEffect(() => {
    if (!refresh) return;
    const timer = window.setInterval(() => { if (!document.hidden) void reload(); }, 5000);
    return () => window.clearInterval(timer);
  }, [refresh, reload]);
  if (remote.loading && !order) return <Loading/>;
  if (remote.error || !order) return <ErrorState message={remote.error ?? 'Not found'} retry={reload}/>;
  const ru = locale === 'ru';
  const toppingUp = !!order.topUpKeyId;
  const meta = order.metadata;
  const crypto = cryptoPayments && ['nowpayments', 'ton'].includes(order.paymentProvider);
  const invoiceDates = [Date.parse(order.reservedUntil)];
  if (crypto && typeof meta.expirationEstimateDate === 'string') {
    const expiry = Date.parse(meta.expirationEstimateDate);
    if (Number.isFinite(expiry)) invoiceDates.push(expiry);
  }
  const invoiceDeadline = Math.min(...invoiceDates);
  const pending = order.status === 'PENDING' && invoiceDeadline > Date.now();
  return <>
    <PageTitle eyebrow={order.id.slice(0, 8)} title={toppingUp ? `${t('topUp')} · ${order.productName}` : order.productName}
      action={<StatusPill status={orderDisplayStatus(order)} topUp={toppingUp}/>}/>
    <div className="order-detail">
      {cryptoPayments && crypto && order.amount && ['PENDING', 'EXPIRED', 'FAILED'].includes(order.status) && !!meta.payAddress &&
        <CryptoInvoice key={order.id} order={{ ...order, amount: order.amount }} deadline={invoiceDeadline} reload={reload}/>}
      <section className="panel">
        <h2>{t('order')}</h2>
        <dl className="detail-list">
          <div><dt>ID</dt><dd><code>{order.id}</code></dd></div>
          <div><dt>{t('amount')}</dt><dd>{order.amount && order.currency ? money(order.amount, locale, order.currency) : '—'}</dd></div>
          <div><dt>{ru ? 'На баланс ключа' : 'Key balance credit'}</dt><dd>{money(order.creditAmount, locale)}</dd></div>
          {order.usdRubRate && <div><dt>{ru ? 'Курс счёта' : 'Invoice exchange rate'}</dt><dd>1 USD = {money(order.usdRubRate, locale, 'RUB', 8)}</dd></div>}
          <div><dt>{t('paymentMethod')}</dt><dd>{paymentMethodLabel(order.paymentProvider, locale)}</dd></div>
          <div><dt>{t('created')}</dt><dd>{formatDate(order.createdAt, locale)}</dd></div>
        </dl>
        {order.paymentProvider === 'mock' ? <div className="info-box"><p>{ru ? 'Локальный тестовый счёт. Реальные деньги не списываются.' : 'Local test invoice. No real money is charged.'}</p></div>
          : meta.testPayment === true && <div className="info-box"><p>{ru ? 'Тестовый платёж — реальные деньги не списываются.' : 'Test payment — no real money is charged.'}</p></div>}
        {order.paymentProvider === 'admin_grant' && <div className="info-box"><p>{ru ? 'Бесплатный пробный ключ выдан администратором. Оплата не требуется. Лимит и срок действия указаны в разделе «API-ключи».' : 'An administrator issued this free trial key. No payment is required. See API keys for its allowance and expiration.'}</p></div>}
        {order.paymentProvider === 'robokassa' && order.status === 'PENDING' && <div className="info-box"><p>{ru ? 'Ожидаем подтверждение платежа. Если вы уже оплатили счёт, повторная оплата не требуется. Статус обновится автоматически.' : 'Waiting for payment confirmation. If you have already paid, there is no need to pay again. The status will update automatically.'}</p></div>}
        {order.status === 'PAID' && <div className="info-box"><Activity/><p>{t(toppingUp ? 'paidAwaitingTopUpHint' : 'paidAwaitingKeyHint')}</p></div>}
        {pending && order.paymentProvider === 'robokassa' && order.checkoutUrl && <p>{ru ? 'Оплачивая счёт, вы принимаете ' : 'By paying this invoice, you accept the '}<Link to="/offer">{ru ? 'публичную оферту' : 'public offer'}</Link>.</p>}
        {actionError && <div className="form-error">{actionError}</div>}
        <div className="card-actions">
          {pending && order.checkoutUrl && ['robokassa', 'stripe'].includes(order.paymentProvider) && <a className="button" href={order.checkoutUrl}>{order.paymentProvider === 'robokassa' ? (ru ? 'Оплатить через СБП' : 'Pay via SBP') : t('continuePayment')}<ArrowRight size={16}/></a>}
          {pending && order.paymentProvider === 'mock' && <button className="button" onClick={async () => {
            setActionError('');
            try { await api(`/api/payments/mock/${order.id}/complete`, { method: 'POST' }); await remote.reload(); }
            catch (error) { setActionError(error instanceof Error ? error.message : String(error)); }
          }}>{t('completeMock')}</button>}
          {refresh && <button className="button ghost" type="button" onClick={() => void remote.reload()}><RefreshCw size={16}/>{t('status')}</button>}
        </div>
      </section>
      {order.apiKeyId && <section className="panel success-panel">
        <ShieldCheck/>
        <h2>{toppingUp ? (ru ? 'Баланс пополнен' : 'Balance topped up') : (ru ? 'Ключ готов' : 'Your key is ready')}</h2>
        <p>{toppingUp
          ? (ru ? `${money(order.creditAmount, locale)} зачислено на ключ ${order.keyHint}.` : `${money(order.creditAmount, locale)} added to key ${order.keyHint}.`)
          : order.keyHint}</p>
        <div className="card-actions">
          {toppingUp ? <Link className="button" to={`/dashboard/usage?${new URLSearchParams({ key: order.apiKeyId })}`}>{t('usageHistory')}<ArrowRight size={16}/></Link>
            : <Link className="button" to={`/dashboard/keys/${order.apiKeyId}/setup`}>{t('connectKey')}<ArrowRight size={16}/></Link>}
          <Link className="button ghost" to="/dashboard/keys">{t('keys')}</Link>
        </div>
      </section>}
    </div>
  </>;
}

function ProfilePage() {
  const { t, locale, theme } = usePreferences();
  const { user, refresh } = useAuth();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setMessage(''); setError('');
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api('/api/profile', { method: 'PATCH', body: JSON.stringify({
        name: String(form.get('name')).trim(), locale, theme,
      }) });
      await refresh();
      setMessage(locale === 'ru' ? 'Профиль сохранён.' : 'Profile saved.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  return <><PageTitle eyebrow="Account / Profile" title={t('profile')}/>
    <form className="profile-grid" onSubmit={submit} onChange={() => setMessage('')}>
      <section className="panel"><h2>{t('profile')}</h2>
        <Field label={t('name')} name="name" defaultValue={user?.name ?? ''} required minLength={2} maxLength={100}/>
        <Field label={t('email')} name="email" defaultValue={user?.email ?? ''} disabled/>
        {error && <p className="form-error" role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        <button className="button" disabled={busy}>{busy ? t('loading') : t('save')}</button>
      </section>
    </form>
  </>;
}

function AdminOverview() {
  const { t, locale } = usePreferences();
  const remote = useRemote(() => api<{ stats: Record<string, string | number>; economics: Record<string, string> }>('/api/admin/stats'));
  const stats = remote.data?.stats;
  return <><PageTitle eyebrow="Operations / Admin" title={t('overview')}/>
    {remote.loading ? <Loading/> : remote.error ? <ErrorState message={remote.error} retry={remote.reload}/> : <div className="stat-grid admin-stats">
      <StatCard icon={Users} label={t('users')} value={String(stats?.users ?? 0)} accent="blue"/>
      <StatCard icon={KeyRound} label={t('activeKeys')} value={String(stats?.activeKeys ?? 0)} accent="violet"/>
      <StatCard icon={CircleDollarSign} label={locale === 'ru' ? 'Получено оплат · USD' : 'Payments received · USD'} value={money(stats?.grossRevenue ?? 0, locale)} accent="green"/>
      <StatCard icon={Gauge} label={t('upstreamCost')} value={money(stats?.wholesaleCost ?? 0, locale, 'USD')} accent="orange"/>
      <StatCard icon={KeyRound} label={locale === 'ru' ? 'Из них пробные ключи · USD' : 'Of which trial keys · USD'} value={money(stats?.trialWholesaleCost ?? 0, locale, 'USD', 6)} accent="orange"/>
      <StatCard icon={BarChart3} label={locale === 'ru' ? 'Валовая прибыль по расходу' : 'Usage gross profit'} value={money(stats?.usageGrossProfit ?? 0, locale, 'USD', 6)} accent="violet"/>
      <StatCard icon={Package} label={t('pending')} value={String(stats?.pendingOrders ?? 0)} accent="blue"/>
    </div>}
    {remote.data?.economics && <section className="panel economics-panel"><div><span className="checkout-kicker">UNIT ECONOMICS</span>
      <h2>{locale === 'ru' ? 'Экономика новых продаж' : 'New-sale economics'}</h2>
      <p>{locale === 'ru' ? 'Бесплатные выдачи и тестовые оплаты не увеличивают выручку. Реальный расход пробных ключей включён в себестоимость. Полученная предоплата не равна прибыли: часть баланса клиент ещё не потратил.' : 'Free grants and test payments do not increase revenue. Actual trial usage is included in provider cost. Prepaid receipts are not profit: customers still have unused balances.'}</p></div>
      <div className="economics-equation"><span><small>{locale === 'ru' ? 'Оплата' : 'Payment'}</small><b>20 USD</b></span><i>−</i>
        <span><small>{locale === 'ru' ? 'Себестоимость' : 'Provider cost'}</small><b>{remote.data.economics.exampleCost} USD</b></span><i>=</i>
        <span className="economics-result"><small>{locale === 'ru' ? 'До расходов' : 'Before expenses'}</small><b>{remote.data.economics.exampleGrossProfit} USD</b></span></div>
      <p>{locale === 'ru' ? 'Наценка' : 'Markup'} ×{remote.data.economics.markup} · {locale === 'ru' ? 'Расчётная маржа' : 'Projected margin'} {remote.data.economics.grossMarginPercent}%.
        {locale === 'ru' ? ' Комиссии, налоги, сервер, возвраты и изменения себестоимости нужно учитывать отдельно. Число пользователей на ключе не умножает прибыль.' : ' Account separately for fees, taxes, hosting, refunds and provider cost changes. Users per upstream key do not multiply profit.'}</p>
      {Number(stats?.unsettledUsage) > 0 && <p className="warning-text">{locale === 'ru' ? 'Есть запросы с незавершённым учётом: ' : 'Requests with unresolved accounting: '}{stats?.unsettledUsage}</p>}
      <Link className="button ghost small" to="/admin/orders">{locale === 'ru' ? 'Открыть платежи' : 'Open payments'}<ArrowRight size={16}/></Link>
    </section>}
    <ProviderBalances/>
  </>;
}

interface ProviderCredential {
  id: string;
  poolName: string;
  label: string;
  keyHint: string;
  status: 'ACTIVE' | 'DEGRADED' | 'DISABLED' | 'EXHAUSTED';
  priority: number;
  assignedUsers: number;
  inFlight: number;
  routingRetryAt: string | null;
  recentSpeed: { model: string; endpoint: string; firstByteMs: number; bytesPerSecond: number; measuredAt: string } | null;
  maxConcurrency: number;
  spendLimit: string | null;
  testOnly: boolean;
  availableModels: string[];
  catalogValidUntil: string | null;
  lastUsedAt: string | null;
  lastHealthAt: string | null;
  lastError: string | null;
}

interface ModelRate {
  id: string;
  poolId: string;
  providerName: string;
  model: string;
  inputPerMillion: string;
  outputPerMillion: string;
  cachedInputPerMillion: string;
  perRequest: string;
  perSecond: string;
  mediaOptions: Record<string, unknown>;
  longContextThreshold: number | null;
  longContextMultiplier: string;
  peakMultiplier: string;
  active: boolean;
}

function ModelRateFields({ rate }: { rate?: ModelRate }) {
  const { t, locale } = usePreferences();
  const ru = locale === 'ru';
  return <>
    <Field label={t('inputRate')} name="inputRate" type="number" min="0" step="0.00000001" defaultValue={rate?.inputPerMillion ?? '0'} required autoFocus={Boolean(rate)}/>
    <Field label={t('outputRate')} name="outputRate" type="number" min="0" step="0.00000001" defaultValue={rate?.outputPerMillion ?? '0'} required/>
    <Field label={t('cachedRate')} name="cachedRate" type="number" min="0" step="0.00000001" defaultValue={rate?.cachedInputPerMillion ?? '0'} required/>
    <Field label={t('requestRate')} name="requestRate" type="number" min="0" step="0.00000001" defaultValue={rate?.perRequest ?? '0'} required/>
    <Field label={ru ? 'Закупочная цена за секунду видео' : 'Wholesale price per video second'} name="secondRate" type="number" min="0" step="0.00000001" defaultValue={rate?.perSecond ?? '0'} required/>
    <Field label={t('contextThreshold')} name="contextThreshold" type="number" min={1} defaultValue={rate?.longContextThreshold ?? ''} placeholder="272000"/>
    <Field label={t('contextMultiplier')} name="contextMultiplier" type="number" min={1} step="0.0001" defaultValue={rate?.longContextMultiplier ?? '1'} required/>
    <Field label={ru ? 'Множитель часов пик' : 'Peak-hour multiplier'} name="peakMultiplier" type="number" min={1} max={10} step="0.0001" defaultValue={rate?.peakMultiplier ?? ''} placeholder="1"/>
    <label className="field admin-wide-field"><span>{ru ? 'Параметры, включённые в цену (JSON)' : 'Options included in this price (JSON)'}</span><textarea name="mediaOptions" defaultValue={JSON.stringify(rate?.mediaOptions ?? {}, null, 2)} rows={3} placeholder={'{"seconds":[4,8],"size":["1280x720"]}'}/></label>
    <p className="form-hint admin-wide-field">{ru ? 'Видео: укажите seconds и цену за секунду. Для редактирования изображений добавьте operations: ["edit"]. size, quality и другие платные опции разрешайте только после проверки цены поставщика.' : 'Videos require seconds and a per-second price. Enable image edits with operations: ["edit"]. Allow size, quality and other paid options only after verifying the provider price.'}</p>
  </>;
}

function AdminProviders() {
  const { t, locale } = usePreferences();
  const ru = locale === 'ru';
  const pools = useRemote(() => api<{ pools: AnyRecord[] }>('/api/admin/pools'), []);
  const creds = useRemote(() => api<{ credentials: ProviderCredential[]; priceTolerancePercent: number; maxAttempts: number }>('/api/admin/credentials'), []);
  const rates = useRemote(() => api<{ rates: ModelRate[] }>('/api/admin/rates'), []);
  const [error, setError] = useState('');
  const [credentialError, setCredentialError] = useState('');
  const [rateError, setRateError] = useState('');
  const [addRateError, setAddRateError] = useState('');
  const [editingCredential, setEditingCredential] = useState<string | null>(null);
  const [editingRate, setEditingRate] = useState<string | null>(null);
  const [credentialBusy, setCredentialBusy] = useState(false);
  const [rateBusy, setRateBusy] = useState(false);
  const protocols = [ ['OPENAI', 'Responses + Chat Completions'], ['OPENAI_CHAT', 'Chat Completions'],
    ['ANTHROPIC', 'Anthropic Messages'], ['GEMINI', 'Gemini'], ['IMAGES', 'Images'], ['VIDEOS', 'Videos'] ];
  const poolList = pools.data?.pools ?? [];
  const credentials = creds.data?.credentials ?? [];
  const sortedCredentials = [...credentials].sort((a, b) => {
    const active = (credential: ProviderCredential) => credential.status === 'ACTIVE'
      && !!credential.catalogValidUntil && Date.parse(credential.catalogValidUntil) > Date.now()
      && (!credential.routingRetryAt || Date.parse(credential.routingRetryAt) <= Date.now());
    return Number(active(b)) - Number(active(a))
      || b.priority - a.priority
      || a.assignedUsers - b.assignedUsers
      || (a.lastUsedAt ? Date.parse(a.lastUsedAt) : 0) - (b.lastUsedAt ? Date.parse(b.lastUsedAt) : 0)
      || a.poolName.localeCompare(b.poolName)
      || a.label.localeCompare(b.label);
  });
  const modelRates = rates.data?.rates ?? [];
  const credentialIndex = credentials.findIndex(({ id }) => id === editingCredential);
  const rateIndex = modelRates.findIndex(({ id }) => id === editingRate);
  const selectedCredential = credentials[credentialIndex];
  const sortedCredentialIndex = sortedCredentials.findIndex(({ id }) => id === editingCredential);
  const selectedRate = modelRates[rateIndex];
  const editLabel = ru ? 'Редактировать' : 'Edit';
  const cancelLabel = ru ? 'Отмена' : 'Cancel';

  async function addPool(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const element = event.currentTarget; const form = new FormData(element); setError('');
    try {
      await api('/api/admin/pools', { method: 'POST', body: JSON.stringify({
        name: form.get('name'), slug: form.get('slug'), baseUrl: form.get('baseUrl'),
        protocol: form.get('protocol'), parentPoolId: form.get('parentPoolId') || null,
        routingPriority: Number(form.get('routingPriority')),
        credentialCapacity: Number(form.get('capacity')), active: true,
      }) });
      element.reset(); await pools.reload();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }

  async function addCredential(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const element = event.currentTarget; const form = new FormData(element); setError('');
    try {
      await api(`/api/admin/pools/${form.get('poolId')}/credentials`, { method: 'POST', body: JSON.stringify({
        label: form.get('label'), apiKey: form.get('apiKey'),
        maxConcurrency: Number(form.get('maxConcurrency')), priority: 100, spendLimit: String(form.get('spendLimit') || '') || null,
        testOnly: form.has('testOnly'),
      }) });
      element.reset(); await Promise.all([creds.reload(), pools.reload()]);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }

  async function saveRate(event: FormEvent<HTMLFormElement>, rate?: ModelRate) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const setFormError = rate ? setRateError : setAddRateError;
    setFormError('');
    setRateBusy(true);
    try {
      await api('/api/admin/rates', { method: 'POST', body: JSON.stringify({
        poolId: rate?.poolId ?? form.get('poolId'), model: rate?.model ?? form.get('model'),
        inputPerMillion: form.get('inputRate'), outputPerMillion: form.get('outputRate'),
        cachedInputPerMillion: form.get('cachedRate'), perRequest: form.get('requestRate') || '0',
        perSecond: form.get('secondRate') || '0', mediaOptions: JSON.parse(String(form.get('mediaOptions') || '{}')),
        longContextThreshold: form.get('contextThreshold') ? Number(form.get('contextThreshold')) : null,
        longContextMultiplier: form.get('contextMultiplier') || '1', active: !rate || form.has('active'),
        ...(form.get('peakMultiplier') ? { peakMultiplier: Number(form.get('peakMultiplier')) } : {}),
      }) });
      if (rate) setEditingRate(null);
      else element.reset();
      await rates.reload();
    } catch (cause) { setFormError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setRateBusy(false); }
  }

  async function updateCredential(credential: ProviderCredential, change: Partial<Pick<ProviderCredential, 'label' | 'status' | 'priority' | 'maxConcurrency' | 'spendLimit' | 'testOnly'>> & { apiKey?: string }, closeEditor = false) {
    setCredentialBusy(true);
    setCredentialError('');
    try {
      await api(`/api/admin/credentials/${credential.id}`, { method: 'PATCH', body: JSON.stringify(change) });
      if (closeEditor) setEditingCredential(null);
      await Promise.all([creds.reload(), pools.reload()]);
    } catch (cause) {
      setCredentialError(ru && cause instanceof ApiError && cause.code === 'CREDENTIAL_IN_USE'
        ? 'Секрет нельзя заменить, пока он нужен для запросов, доступных видео или выпуска ключа.'
        : cause instanceof Error ? cause.message : String(cause));
    }
    finally { setCredentialBusy(false); }
  }

  function saveCredential(event: FormEvent<HTMLFormElement>, credential: ProviderCredential) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const apiKey = String(form.get('apiKey') ?? '').trim();
    const testOnly = form.has('testOnly');
    void updateCredential(credential, {
      label: String(form.get('label')), priority: Number(form.get('priority')),
      maxConcurrency: Number(form.get('maxConcurrency')), spendLimit: String(form.get('spendLimit') ?? '') || null,
      ...(apiKey && { apiKey }), ...(testOnly !== credential.testOnly && { testOnly }),
    }, true);
  }

  async function removeCredential(credential: ProviderCredential) {
    if (!confirm(ru
      ? `Удалить «${credential.label}» из Ksapi? Если подходящей замены нет, запросы привязанных клиентов могут перестать работать.`
      : `Remove “${credential.label}” from Ksapi? Linked customers may lose access if there is no replacement.`)) return;
    setCredentialBusy(true);
    setCredentialError('');
    try {
      await api(`/api/admin/credentials/${credential.id}`, { method: 'DELETE' });
      setEditingCredential(null);
      await Promise.all([creds.reload(), pools.reload()]);
    } catch (cause) {
      setCredentialError(ru && cause instanceof ApiError && cause.code === 'CREDENTIAL_IN_USE'
        ? 'Ключ нужен для активных запросов, доступных видео или незавершённого выпуска CE.'
        : cause instanceof Error ? cause.message : String(cause));
    } finally { setCredentialBusy(false); }
  }

  return <>
    <PageTitle eyebrow="Routing / Providers" title={t('providers')}/>
    <ProviderBalances/>
    <ProviderKeys/>
    <AdminVideos/>
    {error && <div className="form-error">{error}</div>}
    <div className="admin-form-grid">
      <form className="panel compact-form" onSubmit={addPool}>
        <h2>{t('addProvider')}</h2>
        <Field label={t('providerName')} name="name" required/>
        <Field label={t('slug')} name="slug" required pattern="[a-z0-9-]+"/>
        <Field label={t('baseUrl')} name="baseUrl" type="url" required placeholder="https://provider.example"/>
        <label className="field"><span>{ru ? 'Протокол' : 'Protocol'}</span><select name="protocol">{protocols.map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label>
        <label className="field"><span>{ru ? 'Объединить с пулом' : 'Link to pool'}</span><select name="parentPoolId"><option value="">{ru ? 'Отдельный пул' : 'Standalone pool'}</option>{poolList.filter((pool) => !pool.parentPoolId).map((pool) => <option key={String(pool.id)} value={String(pool.id)}>{String(pool.name)}</option>)}</select></label>
        <Field label={ru ? 'Приоритет маршрута' : 'Routing priority'} name="routingPriority" type="number" min={0} max={10000} defaultValue={0} required/>
        <Field label={t('usersPerKey')} name="capacity" type="number" min={1} defaultValue={2} required/>
        <div className="admin-form-actions"><button className="button"><Plus size={18}/>{t('add')}</button></div>
      </form>
      <form className="panel compact-form" onSubmit={addCredential}>
        <h2>{t('addCredential')}</h2>
        <label className="field"><span>{t('provider')}</span><select name="poolId" required>{pools.data?.pools.map((pool) => <option key={String(pool.id)} value={String(pool.id)}>{String(pool.name)}</option>)}</select></label>
        <Field label={t('label')} name="label" autoComplete="off" required/>
        <Field label={t('apiKey')} name="apiKey" type="password" autoComplete="new-password" required/>
        <Field label={t('maxConcurrency')} name="maxConcurrency" type="number" min={1} defaultValue={8} required/>
        <Field label={t('spendLimit')} name="spendLimit" type="number" min="0.00000001" step="0.00000001"/>
        <div className="admin-form-actions">
          <label className="admin-checkbox"><input type="checkbox" name="testOnly"/>{ru ? 'Только для тестовой оплаты' : 'Use for mock payments only'}</label>
          <button className="button"><Plus size={18}/>{t('add')}</button>
        </div>
      </form>
      <form className="panel compact-form" onSubmit={event => void saveRate(event)}>
        <h2>{t('addRate')}</h2>
        <label className="field"><span>{t('provider')}</span><select name="poolId" required>{pools.data?.pools.map((pool) => <option key={String(pool.id)} value={String(pool.id)}>{String(pool.name)}</option>)}</select></label>
        <Field label={t('model')} name="model" required placeholder="model-id"/>
        <ModelRateFields/>
        {addRateError && <p className="form-error" role="alert">{addRateError}</p>}
        <div className="admin-form-actions"><button className="button" disabled={rateBusy}><Plus size={18}/>{t('add')}</button></div>
      </form>
    </div>
    <section className="panel"><h2>{t('providers')}</h2><DataTable headers={[t('provider'), ru ? 'Протокол' : 'Protocol', ru ? 'Родительский пул' : 'Parent pool', t('baseUrl'), t('usersPerKey'), 'Credentials', 'Assigned']} rows={poolList.map((pool) => [String(pool.name), protocols.find(([id]) => id === pool.protocol)?.[1] ?? '—', String(poolList.find(({ id }) => id === pool.parentPoolId)?.name ?? '—'), <code>{String(pool.baseUrl)}</code>, pool.slotLimit === null ? (ru ? 'Без лимита' : 'Unlimited') : String(pool.slotLimit ?? pool.credentialCapacity), String(pool.credentialCount), String(pool.assignedKeys)])}/></section>
    <section className="panel"><div className="panel-head"><h2>{t('upstreamCredentials')}</h2><button className="button ghost small" onClick={() => void creds.reload()}><RefreshCw size={15}/>{t('status')}</button></div>
      {(credentialError && !selectedCredential || creds.error) && <p className="form-error" role="alert">{creds.error || credentialError}</p>}
      {creds.data && <p className="form-hint">{ru
        ? `Среди доступных вариантов в пределах +${creds.data.priceTolerancePercent}% от минимальной цены учитываем скорость и текущую нагрузку. Попыток на запрос — до ${creds.data.maxAttempts}. Показаны время до первого байта и скорость для последней измеренной модели.`
        : `Within ${creds.data.priceTolerancePercent}% of the lowest eligible price, routing considers speed and current load. Up to ${creds.data.maxAttempts} attempts per request. First byte and transfer speed refer to the most recently measured model.`}</p>}
      <DataTable headers={[t('provider'), t('label'), t('apiKey'), ru ? 'Приоритет' : 'Priority', ru ? 'Привязано пользователей' : 'Assigned users',
        ru ? 'Запросы / лимит' : 'In flight / limit', ru ? 'Первый байт · скорость' : 'First byte · speed', t('status'), t('catalogModels'), t('lastHealthCheck'), t('providerIssue'), ru ? 'Действия' : 'Actions']}
        rows={sortedCredentials.map(credential => {
          const { availableModels: models, status, catalogValidUntil, recentSpeed, routingRetryAt } = credential;
          const stale = status === 'ACTIVE' && (!catalogValidUntil || Date.parse(catalogValidUntil) <= Date.now());
          return [credential.poolName, <span>{credential.label}{credential.testOnly && <small className="catalog-status"> · {ru ? 'Тестовый' : 'Test only'}</small>}</span>, <code>{credential.keyHint}</code>, credential.priority, credential.assignedUsers,
            `${credential.inFlight} / ${credential.maxConcurrency}`,
            recentSpeed ? <span title={`${recentSpeed.endpoint} · ${formatDate(recentSpeed.measuredAt, locale)}`}>
              {Math.round(recentSpeed.firstByteMs)} {ru ? 'мс' : 'ms'} · {(recentSpeed.bytesPerSecond / 1024).toLocaleString(locale, { maximumFractionDigits: 1 })} {ru ? 'КиБ/с' : 'KiB/s'}
              <br/><small>{recentSpeed.model}</small></span> : '—',
            routingRetryAt && Date.parse(routingRetryAt) > Date.now() && status === 'ACTIVE'
              ? <span className="status-pill pending"><i/>{ru ? 'Пауза до' : 'Retry at'} {new Date(routingRetryAt).toLocaleTimeString(locale)}</span>
              : <StatusPill status={stale ? 'DEGRADED' : status}/>,
            <span title={models.join(', ')}>{models.length || '—'}</span>, formatDate(credential.lastHealthAt, locale),
            <span className="credential-issue">{credential.lastError ?? '—'}</span>,
            <div className="admin-table-actions">
              <button type="button" className="button small ghost" disabled={credentialBusy} aria-expanded={editingCredential === credential.id} onClick={() => { setCredentialError(''); setEditingCredential(editingCredential === credential.id ? null : credential.id); }}>{editLabel}</button>
              <button type="button" className="button small ghost admin-delete" disabled={credentialBusy} onClick={() => void removeCredential(credential)}>{ru ? 'Удалить' : 'Delete'}</button>
            </div>];
        })}
        detail={selectedCredential && { index: sortedCredentialIndex, content: <form key={selectedCredential.id} className="admin-table-editor" onSubmit={event => saveCredential(event, selectedCredential)}>
          <strong className="admin-wide-field">{selectedCredential.poolName} · {selectedCredential.keyHint}</strong>
          <Field label={t('label')} name="label" defaultValue={selectedCredential.label} minLength={2} maxLength={100} autoComplete="off" autoFocus required/>
          <Field label={ru ? 'Новый API-ключ' : 'New API key'} name="apiKey" type="password" minLength={8} maxLength={2000} autoComplete="new-password" placeholder={ru ? 'Оставьте пустым, чтобы сохранить текущий' : 'Leave blank to keep the current key'}/>
          <Field label={ru ? 'Приоритет ключа' : 'Key priority'} name="priority" type="number" min={0} max={10000} defaultValue={selectedCredential.priority} required/>
          <Field label={t('maxConcurrency')} name="maxConcurrency" type="number" min={1} max={1000} defaultValue={selectedCredential.maxConcurrency} required/>
          <Field label={t('spendLimit')} name="spendLimit" type="number" min="0" step="0.00000001" defaultValue={selectedCredential.spendLimit ?? ''}/>
          <label className="admin-checkbox"><input type="checkbox" name="testOnly" defaultChecked={selectedCredential.testOnly}/>{ru ? 'Только для тестовой оплаты' : 'Use for mock payments only'}</label>
          {credentialError && <p className="form-error admin-wide-field" role="alert">{credentialError}</p>}
          <div className="admin-form-actions admin-wide-field">
            <div className="admin-table-actions">
              {selectedCredential.status !== 'EXHAUSTED' && <button type="button" className="button small ghost" disabled={credentialBusy} onClick={() => void updateCredential(selectedCredential, { status: 'ACTIVE' })}>{selectedCredential.status === 'DISABLED' ? t('activate') : t('refreshCatalog')}</button>}
              {selectedCredential.status !== 'DISABLED' && <button type="button" className="button small ghost" disabled={credentialBusy} onClick={() => void updateCredential(selectedCredential, { status: 'DISABLED' })}>{t('disable')}</button>}
            </div>
            <div className="admin-table-actions">
              <button type="button" className="button small ghost" disabled={credentialBusy} onClick={() => setEditingCredential(null)}>{cancelLabel}</button>
              <button className="button small" disabled={credentialBusy}>{t('save')}</button>
            </div>
          </div>
        </form> }}/>
    </section>
    <section className="panel"><div className="panel-head"><h2>{t('modelRates')}</h2></div>
      {rates.error && <p className="form-error" role="alert">{rates.error}</p>}
      <DataTable headers={[t('provider'), t('model'), t('inputRate'), t('outputRate'), t('cachedRate'), t('requestRate'), ru ? 'За секунду' : 'Per second', t('contextMultiplier'), ru ? 'Часы пик' : 'Peak hours', t('status'), ru ? 'Действия' : 'Actions']}
        rows={modelRates.map(rate => [rate.providerName, <code>{rate.model}</code>, rate.inputPerMillion, rate.outputPerMillion, rate.cachedInputPerMillion, rate.perRequest, rate.perSecond, rate.longContextThreshold ? `${rate.longContextMultiplier}× > ${rate.longContextThreshold}` : '—', Number(rate.peakMultiplier) > 1 ? `${Number(rate.peakMultiplier)}×` : '—', <StatusPill status={rate.active ? 'ACTIVE' : 'DISABLED'}/>,
          <button type="button" className="button small ghost" disabled={rateBusy} aria-expanded={editingRate === rate.id} onClick={() => { setRateError(''); setEditingRate(editingRate === rate.id ? null : rate.id); }}>{editLabel}</button>])}
        detail={selectedRate && { index: rateIndex, content: <form key={selectedRate.id} className="admin-table-editor" onSubmit={event => void saveRate(event, selectedRate)}>
          <strong className="admin-wide-field">{selectedRate.providerName} · {selectedRate.model}</strong>
          <ModelRateFields rate={selectedRate}/>
          {rateError && <p className="form-error admin-wide-field" role="alert">{rateError}</p>}
          <div className="admin-form-actions admin-wide-field">
            <label className="admin-checkbox"><input type="checkbox" name="active" defaultChecked={selectedRate.active}/>{ru ? 'Тариф активен' : 'Rate is active'}</label>
            <div className="admin-table-actions">
              <button type="button" className="button small ghost" disabled={rateBusy} onClick={() => setEditingRate(null)}>{cancelLabel}</button>
              <button className="button small" disabled={rateBusy}>{t('save')}</button>
            </div>
          </div>
        </form> }}/>
    </section>
  </>;
}

function AdminProducts() {
  const { t, locale } = usePreferences();
  const products = useRemote(() => api<{ products: AnyRecord[]; priceMarkup: string }>('/api/admin/products'), []);
  const pools = useRemote(() => api<{ pools: AnyRecord[] }>('/api/admin/pools'), []);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const duration = form.get('duration');
    setError('');
    try {
      await api('/api/admin/products', { method: 'POST', body: JSON.stringify({
        poolId: form.get('poolId'), name: form.get('name'), slug: form.get('slug'), description: form.get('description'),
        wholesaleCredits: form.get('credits'), currency: 'USD', durationDays: duration ? Number(duration) : null,
        concurrencyLimit: Number(form.get('concurrency')), active: true,
      }) });
      element.reset();
      await products.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  return <>
    <PageTitle title={t('products')}/>
    <div className="notice-line"><CircleDollarSign/>PRICE_MARKUP = <b>{products.data?.priceMarkup ?? '—'}×</b></div>
    {error && <div className="form-error">{error}</div>}
    <form className="panel inline-admin-form" onSubmit={submit}>
      <h2>{t('addProduct')}</h2>
      <label className="field"><span>{t('provider')}</span><select name="poolId" required>
        {pools.data?.pools.map(pool => <option value={String(pool.id)} key={String(pool.id)}>{String(pool.name)}</option>)}
      </select></label>
      <Field label={t('providerName')} name="name" required/>
      <Field label={t('slug')} name="slug" required pattern="[a-z0-9-]+"/>
      <Field label={t('wholesaleCredits')} name="credits" type="number" step="0.0001" min="0.0001" required/>
      <Field label={t('duration')} name="duration" type="number" min={1} placeholder={t('noExpiry')}/>
      <Field label={t('concurrentModelRequests')} name="concurrency" type="number" min={1} defaultValue={2} required/>
      <label className="field wide-field"><span>{t('description')}</span><input name="description"/></label>
      <button className="button"><Plus/>{t('add')}</button>
    </form>
    <section className="panel">
      <DataTable headers={[t('provider'), t('providerName'), t('wholesaleCredits'), locale === 'ru' ? 'Цена, USD' : 'Price, USD', t('duration'), t('status')]} rows={(products.data?.products ?? []).map(product => [
        String(product.providerName), String(product.name), money(String(product.wholesaleCredits), locale, 'USD'),
        money(Number(product.wholesaleCredits) * Number(products.data?.priceMarkup), locale),
        product.durationDays == null ? t('noExpiry') : `${String(product.durationDays)} ${t('days')}`,
        <StatusPill status={product.active ? 'ACTIVE' : 'DISABLED'}/>,
      ])}/>
    </section>
  </>;
}

function AdminUsers() {
  const { t, locale } = usePreferences();
  const { user, refresh } = useAuth();
  const remote = useRemote(() => api<{ users: (User & AnyRecord)[] }>('/api/admin/users'));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  async function update(id: string, body: AnyRecord) {
    if (busy) return;
    setBusy(id); setError('');
    try {
      await api(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      await remote.reload();
      if (id === user?.id) await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(null); }
  }
  return <><PageTitle eyebrow="Access / Users" title={t('users')}/>
    {error && <p className="form-error" role="alert">{error}</p>}
    {remote.loading ? <Loading/> : remote.error ? <ErrorState message={remote.error} retry={remote.reload}/> : <section className="panel">
      <DataTable headers={[t('email'), t('name'), t('role'), t('userStatus'), t('keys'), t('created'), '']}
        rows={(remote.data?.users ?? []).map(u => [
          <Link to={`/admin/users/${u.id}/keys`}>{u.email}</Link>, u.name ?? '—', <StatusPill status={u.role}/>,
          <StatusPill status={String(u.status)}/>, String(u.keyCount), formatDate(String(u.createdAt), locale),
          <div className="row-actions">
            {u.status === 'ACTIVE' && <Link className="text-button" to={`/admin/users/${u.id}/keys`}>{locale === 'ru' ? 'Выдать пробный ключ' : 'Issue trial key'}</Link>}
            <button className="text-button" disabled={!!busy} onClick={() => void update(u.id, { status: u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' })}>
              {u.status === 'ACTIVE' ? (locale === 'ru' ? 'Заблокировать' : 'Suspend') : (locale === 'ru' ? 'Разблокировать' : 'Activate')}
            </button>
            <button className="text-button" disabled={!!busy} onClick={() => void update(u.id, { role: u.role === 'ADMIN' ? 'USER' : 'ADMIN' })}>
              {u.role === 'ADMIN' ? (locale === 'ru' ? 'Сделать пользователем' : 'Make user') : (locale === 'ru' ? 'Сделать администратором' : 'Make admin')}
            </button>
          </div>,
        ])}/>
    </section>}
  </>;
}

function AdminOrders() {
  const { t, locale } = usePreferences();
  const remote = useRemote(() => api<{ orders: AnyRecord[] }>('/api/admin/orders'), []);
  return <>
    <PageTitle title={t('orders')}/>
    {cryptoPayments && <AdminPayments onChange={remote.reload}/>}
    {remote.loading ? <Loading/> : remote.error ? <ErrorState message={remote.error} retry={remote.reload}/> : <section className="panel">
      <DataTable headers={[t('email'), t('order'), t('provider'), t('paymentMethod'), t('amount'), t('status'), t('created')]}
        rows={(remote.data?.orders ?? []).map(order => [
          String(order.userEmail), order.topUpKeyId ? `${t('topUp')} · ${String(order.productName)}` : String(order.productName),
          String(order.providerName), paymentMethodLabel(String(order.paymentProvider), locale), order.paymentProvider === 'archived' ? '—' : money(String(order.amount), locale, String(order.currency)),
          <StatusPill status={String(order.status)} topUp={!!order.topUpKeyId}/>, formatDate(String(order.createdAt), locale),
        ])}/>
    </section>}
  </>;
}

function Monitoring(){const{t}=usePreferences();return <><PageTitle eyebrow="Observability / Grafana" title={t('monitoring')} action={<a className="button" href="/grafana/" target="_blank" rel="noreferrer"><BarChart3/>{t('openGrafana')}</a>}/><div className="monitor-grid"><article className="panel"><Activity/><h2>Service health</h2><p>Readiness checks PostgreSQL and reports upstream state without leaking credentials.</p><a href="/health/ready" target="_blank" rel="noreferrer">/health/ready <ArrowRight/></a></article><article className="panel"><Gauge/><h2>Prometheus</h2><p>Latency, throughput, 5xx rate, event-loop lag, memory, active streams, pool capacity, and cost.</p><code>prometheus:9090</code></article><article className="panel"><BarChart3/><h2>Grafana dashboard</h2><p>Pre-provisioned panels and alerts for saturation, provider degradation, and database health.</p><a href="/grafana/" target="_blank" rel="noreferrer">{t('openGrafana')} <ArrowRight/></a></article></div></>}

export function App() {
  return <><SeoMetadata/><ScrollToRoute/><Routes>
    <Route path="/api-keys" element={<GuidePage slug="api-keys"/>}/><Route path="/tokens" element={<GuidePage slug="tokens"/>}/><Route path="/codex-api" element={<GuidePage slug="codex-api"/>}/>
    <Route path="/offer" element={<LegalPage document="offer"/>}/><Route path="/terms" element={<LegalPage document="terms"/>}/><Route path="/consent" element={<LegalPage document="consent"/>}/><Route path="/privacy" element={<LegalPage document="privacy"/>}/>
    <Route path="/" element={<LandingPage/>}/><Route path="/setup" element={<SetupPage/>}/><Route path="/docs" element={<DocsPage/>}/><Route path="/login" element={<AuthPage key="login" mode="login"/>}/><Route path="/register" element={<AuthPage key="register" mode="register"/>}/>
    <Route path="/password-reset" element={<PasswordResetPage/>}/>
    <Route element={<ProtectedRoute/>}>
      <Route path="/dashboard/chat" element={<Suspense fallback={<FullPageLoading/>}><ModelChat/></Suspense>}/>
      <Route element={<AppShell/>}>
        <Route path="/dashboard" element={<DashboardOverview/>}/>
        <Route path="/dashboard/keys" element={<KeysPage/>}/>
        <Route path="/dashboard/keys/:id/setup" element={<KeySetupPage/>}/>
        <Route path="/dashboard/usage" element={<UsagePage/>}/>
        <Route path="/dashboard/buy" element={<BuyPage/>}/>
        <Route path="/dashboard/orders" element={<OrdersPage/>}/>
        <Route path="/dashboard/orders/:id" element={<OrderPage/>}/>
        <Route path="/dashboard/profile" element={<ProfilePage/>}/>
      </Route>
    </Route>
    <Route element={<ProtectedRoute admin/>}><Route element={<AppShell admin/>}><Route path="/admin" element={<AdminOverview/>}/><Route path="/admin/providers" element={<AdminProviders/>}/><Route path="/admin/products" element={<AdminProducts/>}/><Route path="/admin/users" element={<AdminUsers/>}/><Route path="/admin/users/:id/keys" element={<AdminUserKeys/>}/><Route path="/admin/orders" element={<AdminOrders/>}/><Route path="/admin/monitoring" element={<Monitoring/>}/></Route></Route>
    <Route path="*" element={<NotFoundPage/>}/>
  </Routes></>;
}

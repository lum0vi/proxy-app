import { families, familyUrl } from './model-pricing';

// Public production URLs are deliberately independent of API/runtime secrets.
export const SITE_URL = 'https://ksapi.ru';

export const publicPages = [
  { path: '/models',
    ru: { title: 'Каталог AI-моделей и тарифы API — Ksapi', name: 'Модели', description: 'Сравните цены на модели GPT, Claude, Gemini и другие нейросети в USD и рублях. Ставки на вход, ответ, кэш и генерацию изображений в Ksapi.' },
    en: { title: 'AI models and API pricing — Ksapi', name: 'Models', description: 'Compare GPT, Claude, Gemini and other AI model prices in USD and RUB, including input, output, cache reads and image generation.' } },
  ...families.map(({ name, ru, en }) => ({
    path: familyUrl(name),
    ru: { title: `Модели ${name} и тарифы API — Ksapi`, name, description: `${ru} Сравните тарифы ${name} в рублях и USD, выберите модель и откройте инструкцию по подключению к Ksapi.` },
    en: { title: `${name} models and API pricing — Ksapi`, name, description: `${en} Compare ${name} rates in USD and RUB and set up your preferred model with Ksapi.` },
  })),
  { path: '/terms', ru: { title: 'Пользовательское соглашение Ksapi — правила сервиса', description: 'Пользовательское соглашение Ksapi: регистрация, API-ключи, работа с моделями, бесплатный тестовый доступ, безопасность, права пользователей и контакты.', name: 'Пользовательское соглашение' }, en: { title: 'Ksapi user agreement — Russian service rules', description: 'Read the Russian Ksapi user agreement covering registration, API keys, model access, trial access, security, user rights and support contacts.', name: 'User agreement' } },
  { path: '/offer', ru: { title: 'Публичная оферта Ksapi — условия оказания услуг', description: 'Публичная оферта Ksapi: обработка запросов к моделям, оплата API-ключей, расчёты и возвраты, права сторон и реквизиты исполнителя.', name: 'Публичная оферта' }, en: { title: 'Ksapi public offer — service terms in Russian', description: 'Read the Russian public offer for Ksapi: AI API services, payments, refunds, rights and obligations, and service provider details.', name: 'Public offer' } },
  { path: '/consent', ru: { title: 'Согласие на обработку персональных данных — Ksapi', description: 'Согласие пользователя Ksapi на обработку персональных данных: оператор, цели, перечень данных, срок действия и порядок отзыва согласия.', name: 'Согласие на обработку данных' }, en: { title: 'Ksapi personal data consent — Russian document', description: 'Read the Russian personal data consent for Ksapi: the operator, purposes, data categories, consent duration and withdrawal procedure.', name: 'Personal data consent' } },
  { path: '/privacy', ru: { title: 'Политика конфиденциальности Ksapi', description: 'Какие персональные данные обрабатывает Ksapi, где они хранятся, кому передаются и как обратиться к оператору по вопросам обработки или удаления данных.', name: 'Конфиденциальность' }, en: { title: 'Ksapi privacy policy', description: 'Learn how Ksapi processes, stores and shares personal data and how to contact the operator about your information or request its deletion.', name: 'Privacy' } },
  { path: '/', ru: { title: 'Ksapi — купить API-ключ и токены нейросетей', description: 'API-ключ Ksapi для GPT, Claude, Gemini и других доступных моделей. Оплата по использованию, баланс в USD, подключение Codex, Claude Code и своих приложений.', name: 'Ksapi' }, en: { title: 'Ksapi — prepaid AI API keys and tokens', description: 'One prepaid Ksapi API key for available GPT, Claude, Gemini and other models. Usage-based billing, a USD balance, and guides for Codex, Claude Code and your apps.', name: 'Ksapi' } },
  { path: '/api-keys', ru: { title: 'Купить API-ключ для GPT, Claude и Gemini — Ksapi', description: 'Как купить API-ключ Ksapi: выбрать баланс, оплатить доступным способом и подключить модель. Пополнение выбранного ключа, история расходов и документация.', name: 'Купить API-ключ' }, en: { title: 'Buy an API key for GPT, Claude and Gemini — Ksapi', description: 'Choose a balance, pay using an available method and connect your Ksapi API key. Learn how to top up a selected key and track per-request spending.', name: 'Buy an API key' } },
  { path: '/tokens', ru: { title: 'Купить токены нейросетей: цены и экономия — Ksapi', description: 'Хотите купить токены дешевле? Сравните цены моделей, входные и выходные токены в калькуляторе Ksapi. Баланс API-ключа расходуется на выполненные запросы.', name: 'Токены и стоимость' }, en: { title: 'AI tokens: pricing and ways to save — Ksapi', description: 'Compare model rates, input and output tokens in the Ksapi calculator. Learn how to estimate a request and spend your prepaid API key balance efficiently.', name: 'Tokens and pricing' } },
  { path: '/codex-api', ru: { title: 'API-ключ для Codex: подключение через Ksapi', description: 'Используйте Codex с API-ключом Ksapi. Как выбрать модель, указать адрес API и проверить расход. Инструкции для Windows, macOS и Linux.', name: 'API для Codex' }, en: { title: 'An API key for Codex: connect with Ksapi', description: 'Use Codex with a Ksapi API key. Choose an available model, configure the API base URL and track spending. Setup guides for Windows, macOS and Linux.', name: 'Codex API' } },
  { path: '/setup', ru: { title: 'Подключение Ksapi: Codex, Claude Code, OpenCode', description: 'Пошаговое подключение API-ключа Ksapi: Codex, Claude Code, OpenCode, curl и Node.js. Команды и настройки для Windows, macOS и Linux.', name: 'Подключение' }, en: { title: 'Ksapi setup: Codex, Claude Code and OpenCode', description: 'Connect your Ksapi API key to Codex, Claude Code, OpenCode, curl or Node.js. Step-by-step commands and configuration for Windows, macOS and Linux.', name: 'Setup' } },
  { path: '/docs', ru: { title: 'Документация Ksapi — API моделей, ключи и оплата', description: 'API Ksapi: OpenAI Responses и Chat Completions, Anthropic Messages, Gemini, изображения и видео. Примеры запросов, авторизация, учёт расходов и ошибки.', name: 'Документация API' }, en: { title: 'Ksapi API documentation — models, keys and billing', description: 'Ksapi API reference: OpenAI Responses and Chat Completions, Anthropic Messages, Gemini, images and video. Authentication, request examples, billing and errors.', name: 'API documentation' } },
] as const;

export function pageMetadata(pathname: string, locale: 'ru' | 'en' = 'ru') {
  const path = pathname.replace(/\/+$/, '') || '/';
  const page = publicPages.find(page => page.path === path);
  if (page) return { ...page[locale], path, canonical: `${SITE_URL}${path === '/' ? '/' : path}`, index: !('noindex' in page && page.noindex) };
  const privatePage = /^\/(?:dashboard|admin)(?:\/|$)/.test(path) || ['/login', '/register', '/password-reset', '/app.html'].includes(path);
  const title = privatePage ? (locale === 'ru' ? 'Личный кабинет — Ksapi' : 'Dashboard — Ksapi') : (locale === 'ru' ? 'Страница не найдена — Ksapi' : 'Page not found — Ksapi');
  return { title, description: '', name: title, path, canonical: null, index: false };
}

export function structuredData(pathname: string, locale: 'ru' | 'en' = 'ru') {
  const page = pageMetadata(pathname, locale);
  if (!page.index) return null;
  const organization = { '@type': 'Organization', '@id': `${SITE_URL}/#organization`, name: 'Ksapi', url: `${SITE_URL}/`, logo: `${SITE_URL}/ksapi-mark.svg` };
  const website = { '@type': 'WebSite', '@id': `${SITE_URL}/#website`, url: `${SITE_URL}/`, name: 'Ksapi', alternateName: ['KsApi', 'Ксапи'], publisher: { '@id': organization['@id'] }, inLanguage: locale };
  const breadcrumb = { '@type': 'BreadcrumbList', '@id': `${page.canonical}#breadcrumbs`, itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Ksapi', item: `${SITE_URL}/` },
    ...(page.path === '/' ? [] : [{ '@type': 'ListItem', position: 2, name: page.name, item: page.canonical }]),
  ] };
  return { '@context': 'https://schema.org', '@graph': [organization, website, breadcrumb, {
    '@type': 'WebPage', '@id': `${page.canonical}#webpage`, url: page.canonical, name: page.title, description: page.description,
    isPartOf: { '@id': website['@id'] }, breadcrumb: { '@id': breadcrumb['@id'] }, inLanguage: ['/offer', '/terms', '/consent', '/privacy'].includes(page.path) ? 'ru' : locale,
  }] };
}

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

// Used both at build time and on client-side navigation. Only these marked tags
// are replaced; verification tags, styles and module scripts are left intact.
export function renderSeoHead(pathname: string, locale: 'ru' | 'en' = 'ru') {
  const page = pageMetadata(pathname, locale);
  const meta = (key: string, value: string, property = false) => `<meta data-seo ${property ? 'property' : 'name'}="${key}" content="${escapeHtml(value)}">`;
  const tags = [`<title data-seo>${escapeHtml(page.title)}</title>`, meta('robots', page.index ? 'index, follow, max-image-preview:large' : 'noindex, nofollow')];
  if (!page.index) return tags.join('\n');
  tags.push(meta('description', page.description), `<link data-seo rel="canonical" href="${page.canonical}">`,
    meta('og:type', 'website', true), meta('og:site_name', 'Ksapi', true), meta('og:title', page.title, true),
    meta('og:description', page.description, true), meta('og:url', page.canonical!, true), meta('og:locale', locale === 'ru' ? 'ru_RU' : 'en_US', true),
    meta('og:image', `${SITE_URL}/ksapi-gateway.jpg`, true), meta('og:image:width', '1280', true), meta('og:image:height', '960', true),
    meta('og:image:alt', locale === 'ru' ? 'Ksapi — единый доступ к API нейросетей' : 'Ksapi — one gateway to AI APIs', true),
    meta('twitter:card', 'summary_large_image'), meta('twitter:title', page.title), meta('twitter:description', page.description), meta('twitter:image', `${SITE_URL}/ksapi-gateway.jpg`),
    `<script data-seo type="application/ld+json">${JSON.stringify(structuredData(pathname, locale)).replace(/</g, '\\u003c')}</script>`);
  return tags.join('\n');
}

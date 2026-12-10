import { ArrowRight, BookOpen, ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePreferences } from '../lib/preferences';
import { guideCards, PurchaseGuideLinks } from './PurchaseGuideLinks';

type Guide = {
  title: string; lead: string; action: string;
  sections: { title: string; paragraphs: string[]; bullets?: string[] }[];
  questions: [string, string][];
};

const guides: Record<'api-keys' | 'tokens' | 'codex-api', { ru: Guide; en: Guide }> = {
  'api-keys': {
    ru: {
      title: 'Купить API-ключ для нейросетей',
      lead: 'Ksapi — сервис доступа к API нейросетей с оплатой по использованию. Вы покупаете персональный ключ с балансом, подключаете его к приложению и расходуете баланс на запросы к доступным моделям.',
      action: 'Выбрать баланс ключа',
      sections: [
        { title: 'Что вы получаете после покупки', paragraphs: ['API-ключ Ksapi подходит для доступных в каталоге моделей GPT, Claude, Gemini, Grok, DeepSeek, а также моделей изображений и видео. Состав моделей зависит от выбранного продукта: перед покупкой проверьте каталог и ставки.', 'Выбранная сумма в USDT поступает на баланс ключа целиком. Запросы оплачиваются по тарифам Ksapi, указанным для модели. Это доступ к API и AI-чату Ksapi; подписка на сайт ChatGPT в покупку не входит.'] },
        { title: 'Как купить и начать пользоваться', paragraphs: ['Покупка и дальнейшее управление ключом проходят в личном кабинете.'], bullets: ['Создайте аккаунт и подтвердите email.', 'Выберите продукт и сумму в разделе покупки. Проверьте доступные модели и ограничения.', 'Оплатите счёт одним из предложенных способов. При USDT-переводе используйте сеть TON, адрес и точную сумму из счёта.', 'Дождитесь подтверждения оплаты. Выпущенный ключ появится в кабинете.', 'Откройте «Подключить» у своего ключа и следуйте инструкции для клиента либо используйте AI-чат.'] },
        { title: 'Оплата в рублях и USDT', paragraphs: ['При оформлении счёта показываются доступные способы оплаты: СБП в рублях и USDT в сети TON. Их доступность зависит от настроек оплаты сервиса. Для рублёвого платежа итоговая сумма и курс показаны до оплаты.', 'Баланс и списания ведутся в USDT. Сетевая комиссия криптокошелька и точная сумма перевода учитываются отдельно от выбранного пополнения — ориентируйтесь на выданный счёт. Не переводите средства по реквизитам старого или истёкшего счёта.'] },
        { title: 'Несколько ключей и пополнение', paragraphs: ['Если ключей несколько, пополняйте нужный через его карточку или раздел «Расход». Проверьте выбранный ключ перед оплатой: пополнение зачисляется на него. Покупка нового ключа создаёт отдельный баланс.', 'В кабинете можно проверить остаток и историю списаний. Сохраняйте ключ в секрете: не добавляйте его в публичный Git-репозиторий и не размещайте в коде браузерного приложения. Для собственного сайта вызывайте API через свой сервер.'] },
      ],
      questions: [
        ['Нужна ли ежемесячная подписка?', 'Вы покупаете ключ с предоплаченным балансом. Автоматического ежемесячного списания за такую покупку нет. Срок действия и ограничения конкретного продукта показаны перед оплатой.'],
        ['Это ключ от ChatGPT или OpenAI?', 'Это ключ Ksapi для запросов к API Ksapi. Его нужно использовать с адресом нашего API. Он не предназначен для входа на сайты ChatGPT, Claude или Gemini.'],
        ['Подходит ли один ключ для разных моделей?', 'Да, один баланс используется для моделей, доступных вашему ключу. Их список можно посмотреть в кабинете и через GET /v1/models.'],
      ],
    },
    en: {
      title: 'Buy an API key for AI models', lead: 'Ksapi provides usage-based access to AI APIs. Buy a personal key with a prepaid balance, connect an application and spend your balance on requests to available models.', action: 'Choose a key balance',
      sections: [
        { title: 'What you get', paragraphs: ['Your Ksapi key works with available GPT, Claude, Gemini, Grok and DeepSeek models, plus supported image and video models. Check the models and rates included in your chosen product before paying.', 'Your selected USDT amount is credited in full. Usage is charged at the displayed Ksapi model rates. Your purchase includes access to the Ksapi API and AI chat; it does not include a ChatGPT website subscription.'] },
        { title: 'How to get started', paragraphs: ['Purchase and manage your key in your account.'], bullets: ['Create an account and verify your email.', 'Choose a product and balance; review its models and limits.', 'Pay using an available checkout method. For USDT, use TON and the exact address and amount on the invoice.', 'Wait for payment confirmation and find the issued key in your dashboard.', 'Open the key’s setup guide or use AI Chat.'] },
        { title: 'Pay in RUB or USDT', paragraphs: ['Checkout lists the currently enabled methods: SBP in RUB and USDT on TON. Review the final amount and exchange rate before paying in rubles.', 'Balances and usage are measured in USDT. Your wallet’s network fee and the exact transfer amount are separate from the selected credit amount. Follow the invoice; do not pay an expired or previously used invoice.'] },
        { title: 'Multiple keys and top-ups', paragraphs: ['Top up a specific key from its card or the Usage page. Check the selected key before paying. Purchasing a new key creates a separate balance.', 'Your dashboard shows remaining credit and request charges. Keep keys out of public repositories and browser code. Use your own backend to make API calls for a website.'] },
      ],
      questions: [['Is there a monthly subscription?', 'You buy prepaid key credit without an automatic monthly charge. Review the chosen product’s expiry and limits before purchase.'], ['Is this an OpenAI or ChatGPT key?', 'It is a Ksapi key for the Ksapi API base URL. It does not sign you in to the ChatGPT, Claude or Gemini websites.'], ['Can one key use multiple models?', 'Yes. Models available to your key share its balance. Check the dashboard or GET /v1/models for its catalog.']],
    },
  },
  tokens: {
    ru: {
      title: 'Токены нейросетей: стоимость и экономия', lead: 'Хотите купить токены для GPT, Claude или Gemini? В Ksapi вы пополняете баланс API-ключа, а число доступных запросов зависит от выбранной модели, длины контекста и ответа.', action: 'Посмотреть пакеты',
      sections: [
        { title: 'Что такое токен и за что списывается баланс', paragraphs: ['Токен — единица, на которые модель разбивает текст. Он может быть словом, частью слова или знаком. Количество токенов зависит от языка и модели: символы и слова нельзя точно перевести в токены одним универсальным коэффициентом.', 'Входные токены включают отправленный запрос и переданную историю разговора. Выходные токены — сгенерированный ответ. Для кэшированного ввода, длинного контекста и отдельных режимов могут действовать другие ставки. Изображения и видео тарифицируются по условиям выбранной модели, а не обязательно за текстовые токены.'] },
        { title: 'Сколько стоит миллион токенов', paragraphs: ['Единой цены на миллион токенов нет: ставки ввода, кэша и ответа различаются между моделями. Актуальные цены в USDT и ориентир в рублях смотрите в каталоге на главной странице. Калькулятор позволяет сравнить стоимость на вашем объёме входа и ответа.', 'Для обычного текстового запроса без кэша и специальных тарифов расчёт такой: входные токены / 1 000 000 × ставка ввода + выходные токены / 1 000 000 × ставка ответа. Например, для 10 000 входных и 2 000 выходных токенов это 0,01 ставки ввода плюс 0,002 ставки ответа.'] },
        { title: 'Как покупать токены дешевле и снижать расход', paragraphs: ['Сравнивайте стоимость одинаковой задачи, а не только цену входного миллиона. Дешёвая на входе модель может оказаться дороже при длинном ответе.'], bullets: ['Для простого форматирования, коротких текстов и классификации попробуйте менее дорогую подходящую модель.', 'Ограничьте желаемую длину ответа и убирайте лишнюю историю, если она не нужна для задачи.', 'Учитывайте кэш только там, где он поддерживается и отражается в учёте расхода.', 'Проверьте несколько типичных запросов и сравните качество ответа с фактическим списанием в кабинете.'] },
        { title: 'Баланс ключа или подписка ChatGPT', paragraphs: ['Предоплаченный API-ключ удобен для нерегулярной работы, автоматизации и выбора разных моделей: расход зависит от запросов. Подписка ChatGPT — другой продукт с собственными функциями и ограничениями.', 'При постоянной интенсивной работе подписка может оказаться выгоднее. При редких запросах ключ с оплатой по использованию может стоить меньше. Сравнивайте свой реальный объём и необходимые инструменты: фиксированного процента экономии для всех сценариев нет.'] },
      ],
      questions: [['Можно ли купить ровно миллион токенов?', 'В Ksapi покупается баланс в USDT. Сколько токенов на него получится обработать, зависит от модели, соотношения входа и ответа и действующих ставок.'], ['Где узнать стоимость в рублях?', 'На главной странице рядом с тарифами и в калькуляторе показывается рублёвый ориентир, когда курс доступен. Точная сумма рублёвого платежа фиксируется при создании счёта.'], ['Как проверить, на что ушёл баланс?', 'Откройте раздел «Расход»: там видны учтённые запросы и списания. Для сравнения моделей используйте одинаковые задания и похожую длину ответа.']],
    },
    en: {
      title: 'AI tokens: pricing and ways to save', lead: 'Looking to buy tokens for GPT, Claude or Gemini? With Ksapi you top up an API key balance. The number of requests it covers depends on the model, context and response length.', action: 'View packages',
      sections: [
        { title: 'What a token means', paragraphs: ['A token is a unit of text processed by a model: a word, part of a word or punctuation. Token counts depend on the language and model, so there is no universal characters-to-tokens conversion.', 'Input includes your prompt and submitted conversation history. Output is the generated answer. Cached input, long contexts and specific modes may have different rates. Images and videos follow their model’s pricing units.'] },
        { title: 'The price per million tokens', paragraphs: ['Input, cache and output rates differ between models. See current USDT rates and RUB estimates in the catalog. Use the calculator to compare your expected input and output.', 'For a regular text request without cache or special rates: input tokens / 1,000,000 × input rate + output tokens / 1,000,000 × output rate. For 10,000 input and 2,000 output tokens, this is 0.01 of the input rate plus 0.002 of the output rate.'] },
        { title: 'How to spend less', paragraphs: ['Compare the cost of the same task, including its answer. A low input rate alone does not guarantee a cheaper request.'], bullets: ['Try a less expensive suitable model for simple formatting or classification.', 'Specify the response length and remove irrelevant history.', 'Count on cache savings only where supported and recorded in usage.', 'Test typical tasks and compare answer quality with actual dashboard charges.'] },
        { title: 'An API balance or a ChatGPT subscription', paragraphs: ['Prepaid API access suits occasional work, automation and switching between models. A ChatGPT subscription is a separate product with its own features and limits.', 'A subscription may cost less for heavy daily use; usage-based API access may cost less for occasional requests. Compare your workload and required tools. There is no fixed saving for every scenario.'] },
      ],
      questions: [['Can I buy exactly one million tokens?', 'You buy a USDT balance. The number of tokens it covers depends on the model, input/output split and applicable rates.'], ['Where can I see RUB prices?', 'The catalog and calculator show RUB estimates when exchange-rate data is available. The final RUB payment amount is fixed when an invoice is created.'], ['How do I check spending?', 'Open Usage for recorded requests and charges. Compare models using equivalent tasks and response lengths.']],
    },
  },
  'codex-api': {
    ru: {
      title: 'API-ключ для Codex через Ksapi', lead: 'Подключите Codex к Ksapi, чтобы использовать доступные модели для работы с кодом. Оплата запросов идёт с баланса ключа; параметры подключения и расход доступны в кабинете.', action: 'Выбрать API-ключ',
      sections: [
        { title: 'Что нужно для подключения', paragraphs: ['Нужны аккаунт Ksapi, оплаченный API-ключ и модель с поддержкой Responses, доступная этому ключу. Установите Codex для вашей операционной системы и откройте инструкцию подключения.', 'Для настройки используется адрес https://ksapi.ru/v1. Выберите провайдера Ksapi в конфигурации клиента и укажите ключ способом, описанным в инструкции. Не вставляйте секретный ключ в публичный код или сообщения поддержки.'] },
        { title: 'От покупки до первого запроса', paragraphs: ['В разделе «Подключение» можно выбрать Windows, macOS или Linux. Там есть команды установки, пути к файлам, авторизация и проверка первого ответа.'], bullets: ['Проверьте каталог моделей и купите подходящий ключ.', 'Откройте карточку ключа → «Подключить»: здесь показываются модели именно вашего ключа.', 'Выберите Codex и свою операционную систему, затем выполните шаги инструкции.', 'Отправьте небольшой запрос и проверьте списание в разделе «Расход».'] },
        { title: 'Почему длинные задачи расходуют больше', paragraphs: ['Агент может отправлять несколько запросов для одной задачи, читать файлы, добавлять результаты инструментов и историю в контекст. Стоимость зависит не только от длины вашего первоначального сообщения.', 'Перед большой задачей проверьте остаток баланса и ставки модели. Если контекст становится большим, используйте поддерживаемое клиентом сжатие контекста. Фактический расход смотрите в кабинете.'] },
        { title: 'Claude Code, OpenCode и свои приложения', paragraphs: ['Для Claude Code в Ksapi предусмотрен Anthropic Messages API, для Gemini — совместимые маршруты Gemini API. OpenAI-совместимые приложения могут использовать поддерживаемые Responses и Chat Completions.', 'Подбирайте клиент под протокол модели: наличие API-ключа не делает каждую модель совместимой с любым клиентом. Инструкции для Codex, Claude Code, OpenCode, curl и Node.js собраны в разделе подключения; описание методов — в документации.'] },
      ],
      questions: [['Подписка ChatGPT обязательна?', 'Для запросов через Ksapi используется баланс API-ключа Ksapi. Способ входа и поддержка стороннего провайдера зависят от выбранного клиента — следуйте соответствующей инструкции.'], ['Как узнать точное имя модели?', 'Посмотрите модели в карточке ключа или вызовите GET /v1/models. Пример имени в документации не гарантирует, что эта модель доступна вашему ключу.'], ['Что делать с ошибкой запроса?', 'Проверьте адрес API, ключ, остаток баланса, протокол и имя модели. Расшифровка типичных ошибок есть в документации; если проблема остаётся, напишите в поддержку без передачи секретного ключа.']],
    },
    en: {
      title: 'Connect Codex with a Ksapi API key', lead: 'Use available coding models in Codex through Ksapi. Requests draw from your key balance; setup options and usage are available in your dashboard.', action: 'Choose an API key',
      sections: [
        { title: 'What you need', paragraphs: ['You need a Ksapi account, a funded API key and an available Responses-compatible model. Install Codex for your operating system and follow the setup guide.', 'The API base URL is https://ksapi.ru/v1. Select the Ksapi provider in your client configuration and supply the key as described in the guide. Never include secret keys in public code or support messages.'] },
        { title: 'From purchase to your first request', paragraphs: ['The setup section has Windows, macOS and Linux instructions, including installation, file paths, authentication and a first request.'], bullets: ['Check model availability and purchase a suitable key.', 'Open the key’s Connect page for its specific models.', 'Choose Codex and your operating system, then follow the steps.', 'Send a small request and review its charge in Usage.'] },
        { title: 'Why long tasks cost more', paragraphs: ['An agent can make multiple requests per task, read files and add tool results and history to the context. Cost depends on more than your initial message length.', 'Check your balance and the model rates before large tasks. Use context compaction where supported by your client and review actual spending in the dashboard.'] },
        { title: 'Other clients and your own apps', paragraphs: ['Ksapi provides Anthropic Messages for Claude Code and compatible Gemini API routes. OpenAI-compatible apps can use supported Responses and Chat Completions endpoints.', 'Match your client to the model’s protocol. A key does not make every model compatible with every client. See Setup for Codex, Claude Code, OpenCode, curl and Node.js instructions, and Docs for endpoint details.'] },
      ],
      questions: [['Do I need a ChatGPT subscription?', 'Ksapi API requests use your Ksapi key balance. Authentication and custom-provider support depend on the client; follow its setup instructions.'], ['Where do I find the model name?', 'Check the key’s models in your dashboard or GET /v1/models. A documentation example does not guarantee that a model is available for your key.'], ['How do I troubleshoot a failed request?', 'Check the API base URL, key, balance, protocol and model name. Consult the error reference or contact support without sending your secret key.']],
    },
  },
};

export function PurchaseGuide({ slug }: { slug: keyof typeof guides }) {
  const { locale } = usePreferences();
  const copy = guides[slug][locale];
  return <main className="shell-width purchase-guide">
    <nav className="guide-breadcrumb" aria-label={locale === 'ru' ? 'Навигационная цепочка' : 'Breadcrumb'}><Link to="/">Ksapi</Link><span aria-hidden="true">/</span><span>{guideCards.find(card => card.slug === slug)![locale][0]}</span></nav>
    <header className="purchase-guide-hero"><span className="eyebrow"><BookOpen size={16}/> KSAPI / API</span><h1>{copy.title}</h1><p>{copy.lead}</p>
      <div className="store-actions"><Link className="button large" to="/#pricing">{copy.action}<ArrowRight size={18}/></Link><Link className="button large ghost" to={slug === 'tokens' ? '/#calculator' : '/setup'}>{slug === 'tokens' ? (locale === 'ru' ? 'Калькулятор расхода' : 'Usage calculator') : (locale === 'ru' ? 'Инструкция подключения' : 'Setup guide')}</Link></div>
    </header>
    <div className="purchase-guide-layout"><article className="purchase-guide-content">
      {copy.sections.map(section => <section key={section.title}><h2>{section.title}</h2>{section.paragraphs.map(p => <p key={p}>{p}</p>)}{section.bullets && <ul>{section.bullets.map(item => <li key={item}>{item}</li>)}</ul>}</section>)}
      <section><h2>{locale === 'ru' ? 'Частые вопросы' : 'Frequently asked questions'}</h2><div className="guide-faq">{copy.questions.map(([q, a]) => <details key={q}><summary>{q}<ChevronDown size={18}/></summary><p>{a}</p></details>)}</div></section>
    </article><aside className="purchase-guide-aside"><h2>{locale === 'ru' ? 'Всё под рукой' : 'Useful links'}</h2><p>{locale === 'ru' ? 'Проверьте актуальные ставки и доступные модели перед покупкой.' : 'Check current rates and model availability before purchasing.'}</p>
      <Link to="/#models">{locale === 'ru' ? 'Модели и цены' : 'Models and pricing'}<ArrowRight size={16}/></Link><Link to="/#calculator">{locale === 'ru' ? 'Калькулятор' : 'Calculator'}<ArrowRight size={16}/></Link><Link to="/docs">{locale === 'ru' ? 'Документация API' : 'API documentation'}<ArrowRight size={16}/></Link><Link to="/setup">{locale === 'ru' ? 'Подключение' : 'Setup'}<ArrowRight size={16}/></Link>
    </aside></div>
    <PurchaseGuideLinks/>
  </main>;
}

import type { Locale } from './preferences';

type Kind = 'text' | 'boolean' | 'number';
export interface Parameter {
  name: string;
  kind: Kind;
  value: string;
  description: string;
  group: string;
  source: 'env' | 'admin' | 'default';
  updatedAt: string;
  envName: string;
  envDefined: boolean;
}

export interface Settings {
  revision: number;
  items: Parameter[];
  environment: ServerParameter[];
}

export interface ServerParameter {
  name: string;
  group: keyof typeof serverGroups;
  source: 'env' | 'default' | 'worker' | 'PRODAMUS_FORM_URL' | null;
  value: string | null;
  configured: boolean | null;
}

export const sections = {
  all: ['Все параметры', 'All parameters'],
  pricing: ['Продажи', 'Sales'],
  routing: ['Маршрутизация', 'Routing'],
  providers: ['Провайдеры', 'Providers'],
  proxy: ['Нагрузка', 'Traffic'],
  notifications: ['Уведомления', 'Alerts'],
  app: ['Приложение', 'Application'],
  custom: ['Свои параметры', 'Custom'],
  environment: ['Окружение', 'Environment'],
} as const;

export type Section = keyof typeof sections;
const serverGroups = {
  server: ['Сервер и сеть', 'Server and network'],
  access: ['Доступ и безопасность', 'Access and security'],
  database: ['База данных', 'Database'],
  upstream: ['Провайдер по умолчанию', 'Default provider'],
  worker: ['Доступ к CE и TopAPI · .env.ce', 'CE credentials · TopAPI credentials · .env.ce'],
  payments: ['Оплата и курс', 'Payments and exchange rate'],
  mail: ['Почта', 'Email'],
  monitoring: ['Мониторинг', 'Monitoring'],
  inactive: ['Не используются в этой версии', 'Unused in this version'],
} as const;

const copy: Record<string, [string, string, string?, string?]> = {
  USD_RUB_RATE: ['Курс доллара в рублях', 'USD to RUB rate', 'Курс фиксируется при создании счёта. Выставленные счета сохраняют прежнюю сумму.', 'New invoices lock the current rate. Existing invoices keep the original amount.'],
  PRICE_MARKUP: ['Коэффициент наценки', 'Price multiplier', 'Например, 2 удваивает ставку. Изменение действует для новых ключей.', 'For example, 2 doubles the rate. Only new keys use the new multiplier.'],
  SALES_ENABLED: ['Продажа и пополнение ключей', 'Key purchases and top-ups', 'При отключении ранее выставленные счета остаются в обработке.', 'Turning this off still allows outstanding invoices to be processed.'],
  BALANCE_MIN_USD: ['Минимальная покупка, USD', 'Minimum purchase, USD'],
  BALANCE_DEFAULT_USD: ['Сумма по умолчанию, USD', 'Default amount, USD'],
  BALANCE_MAX_USD: ['Максимальная покупка, USD', 'Maximum purchase, USD'],
  CUSTOM_BALANCE_PRODUCT_ID: ['ID товара для новых ключей', 'Product ID for new keys', 'UUID активного бессрочного товара. Оставьте пустым для автоматического выбора.', 'UUID of an active non-expiring product. Leave blank for automatic selection.'],
  UPSTREAM_KEY_SLOT_LIMIT: ['Мест на ключ провайдера', 'Slots per provider key', 'Пустое поле берёт лимит пула. 0 снимает ограничение мест для всех провайдеров. Лимиты параллельных запросов сохраняются.', 'Blank uses the pool limit. 0 removes the slot cap across providers. Concurrency limits still apply.'],
  USERS_PER_UPSTREAM_KEY: ['Мест по умолчанию в новом пуле', 'Default slots for new pools', 'Для уже созданных пулов используйте общий лимит выше.', 'Use the override above for existing pools.'],
  ROUTING_PRICE_TOLERANCE_PERCENT: ['Допуск к минимальной цене, %', 'Price tolerance, %', 'От 0 до 10. В этих пределах при выборе ключа учитываются скорость и нагрузка.', '0 to 10. Within this range, speed and load affect routing.'],
  ROUTING_MAX_ATTEMPTS: ['Попыток на запрос', 'Attempts per request', 'От 1 до 5 с учётом первой попытки.', '1 to 5 including the first attempt.'],
  UPSTREAM_REQUEST_TIMEOUT_MS: ['Таймаут ответа провайдера, мс', 'Provider request timeout, ms'],
  UPSTREAM_HEALTH_INTERVAL_MS: ['Интервал проверки каталога, мс', 'Catalog check interval, ms'],
  CE_KEY_SYNC_ENABLED: ['Синхронизация ключей CE', 'Sync CE keys'],
  CE_KEY_SYNC_INTERVAL_MS: ['Интервал синхронизации, мс', 'Key sync interval, ms'],
  CE_BALANCE_MONITOR_ENABLED: ['Мониторинг баланса CE', 'Monitor CE account balance'],
  CE_AUTO_PROVISION_KEYS: ['Автовыпуск ключей CE', 'Automatic CE key provisioning', 'Также включает синхронизацию и мониторинг. Укажите группы и настройте доступ в .env.ce.', 'Also enables sync and monitoring. Configure groups and credentials in .env.ce.'],
  CE_PROVISION_GROUPS: ['Группы для автовыпуска', 'Provisioning groups', 'Укажите код пула Ksapi и ID группы PayGo в CE через двоеточие. Например, codex-everywhere:17. Несколько пар разделите запятыми. При ручном добавлении ключей оставьте поле пустым.', 'Enter a Ksapi pool slug and its CE PayGo group ID, e.g. codex-everywhere:17. Separate pairs with commas. Leave blank for manual key management.'],
  CE_PROVISION_FREE_SLOTS: ['Запас свободных мест', 'Target free slots', 'Когда в пуле остаётся меньше свободных мест, автовыпуск запрашивает новый ключ CE.', 'Automatic provisioning requests a CE key when the pool has fewer free slots than this target.'],
  PROVIDER_BALANCE_LOW_USD: ['Порог баланса провайдера, USD', 'Low provider balance, USD'],
  PROVIDER_BALANCE_CHECK_INTERVAL_MS: ['Интервал проверки баланса, мс', 'Balance check interval, ms'],
  PROVIDER_BALANCE_ALERT_REPEAT_HOURS: ['Повтор уведомления, ч', 'Alert repeat interval, hours'],
  ADMIN_ALERT_EMAIL: ['Почта для уведомлений', 'Alert email'],
  KEY_BALANCE_NOTICE_PERCENT: ['Уведомления об остатке, %', 'Remaining balance alerts, %', 'Пороги через запятую, например 20,10,5. Пустое поле отключает письма.', 'Enter thresholds such as 20,10,5. Leave blank to disable.'],
  KEY_EXPIRY_NOTICE_DAYS: ['Напоминания до истечения, дней', 'Days before key expiry', 'Укажите дни через запятую, например 7,3,1. Пустое поле отключает письма.', 'Enter days such as 7,3,1. Leave blank to disable.'],
  PROXY_MAX_ACTIVE_REQUESTS: ['Одновременных запросов', 'Active requests'],
  PROXY_MAX_QUEUED_REQUESTS: ['Запросов в очереди', 'Queued requests'],
  PROXY_CONCURRENCY_WAIT_MS: ['Ожидание в очереди, мс', 'Queue wait, ms'],
  PROXY_KEY_QUEUE_LIMIT: ['Очередь на один ключ', 'Queue per key', 'До 16 коротких запросов на ключ. 0 отключает ожидание. Лимит одновременных генераций сохраняется.', 'Up to 16 small requests per key. Zero disables waiting. Generation limits still apply.'],
  PROXY_REQUESTS_PER_SECOND: ['Запросов в секунду', 'Requests per second'],
  PROXY_MAX_BODY_BYTES: ['Размер одного запроса, байт', 'Request size, bytes', 'Максимум 33 554 432 байта.', 'Up to 33,554,432 bytes.'],
  PROXY_ACTIVE_BODY_BYTES: ['Память активных запросов, байт', 'Active request budget, bytes'],
  PROXY_QUEUED_BODY_BYTES: ['Память очереди, байт', 'Queue budget, bytes'],
  PROXY_BODY_BYTES_PER_SECOND: ['Входящий трафик, байт/с', 'Upload bandwidth, bytes/s'],
  PROXY_BODY_TIMEOUT_MS: ['Таймаут загрузки запроса, мс', 'Upload timeout, ms'],
  PROXY_DATABASE_TIMEOUT_MS: ['Таймаут базы данных, мс', 'Database timeout, ms'],
  PROXY_ASSUMED_MAX_OUTPUT_TOKENS: ['Резерв ответа, токенов', 'Assumed maximum output tokens'],
  PROXY_UNCONFIRMED_COOLDOWN_MS: ['Удержание неподтверждённого резерва, мс', 'Unconfirmed hold, ms'],
  FORCE_STREAM_USAGE: ['Запрашивать расход в потоке', 'Request usage in streams'],
  PROXY_ALLOWED_PATHS: ['Разрешённые пути API', 'Allowed API paths', 'Пути через запятую в пределах списка, заданного на сервере.', 'Comma-separated subset of the paths enabled on the server.'],
  APP_NAME: ['Название сервиса в API', 'Service name in the API'],
  SESSION_TTL_DAYS: ['Срок новых сессий, дней', 'New session lifetime, days'],
  API_KEY_PREFIX: ['Префикс новых API-ключей', 'New API key prefix'],
  VIDEO_GENERATION_ENABLED: ['Генерация видео', 'Video generation'],
  VIDEO_JOB_TIMEOUT_MS: ['Ожидание готовности видео, мс', 'Video job timeout, ms'],
  NODE_ENV: ['Режим работы', 'Runtime environment'],
  PUBLIC_APP_URL: ['Публичный адрес сервиса', 'Public site URL'],
  ADDITIONAL_BROWSER_ORIGINS: ['Дополнительные адреса для браузера', 'Additional browser origins'],
  API_HOST: ['Адрес API', 'API host'],
  API_PORT: ['Порт API', 'API port'],
  APP_BIND_ADDRESS: ['Адрес Nginx на сервере', 'Nginx bind address'],
  APP_PORT: ['Порт Nginx', 'Nginx port'],
  TRUST_PROXY: ['Доверенные прокси', 'Trusted proxies'],
  LOG_LEVEL: ['Уровень логирования', 'Log level'],
  DOTENV_CONFIG_PATH: ['Свой путь к файлу окружения', 'Custom environment file path'],
  ADMIN_EMAIL: ['Почта первого администратора', 'Initial admin email'],
  ADMIN_PASSWORD: ['Начальный пароль администратора', 'Initial admin password'],
  SESSION_SECRET: ['Секрет сессий', 'Session secret'],
  KEY_ENCRYPTION_SECRET: ['Ключ шифрования', 'Encryption key'],
  DATABASE_URL: ['Подключение к PostgreSQL', 'PostgreSQL connection string'],
  POSTGRES_DB: ['Имя базы PostgreSQL', 'PostgreSQL database'],
  POSTGRES_USER: ['Пользователь PostgreSQL', 'PostgreSQL user'],
  POSTGRES_PASSWORD: ['Пароль PostgreSQL', 'PostgreSQL password'],
  POSTGRES_HOST_PORT: ['Порт PostgreSQL на сервере', 'PostgreSQL host port'],
  DEFAULT_UPSTREAM_NAME: ['Название провайдера', 'Provider name'],
  DEFAULT_UPSTREAM_SLUG: ['Идентификатор провайдера', 'Provider slug'],
  UPSTREAM_BASE_URL: ['Базовый адрес API провайдера', 'Provider API base URL'],
  AFFINITY_TTL_HOURS: ['Срок привязки сессии, ч', 'Session affinity lifetime, hours'],
  CE_PROVISION_EMAIL: ['Почта аккаунта CE', 'CE account email'],
  CE_PROVISION_PASSWORD: ['Пароль аккаунта CE', 'CE account password'],
  CE_PROVISION_REFRESH_TOKEN: ['Токен обновления CE', 'CE refresh token'],
  TOPAPI_USER_ID: ['Идентификатор аккаунта TopAPI', 'TopAPI user ID'],
  TOPAPI_ACCESS_TOKEN: ['Токен управления TopAPI', 'TopAPI management token'],
  USD_RATES_URL: ['Источник курса доллара', 'USD exchange rate source'],
  PAYMENT_METHODS: ['Способы оплаты', 'Payment methods'],
  PAYMENT_CURRENCIES: ['Валюты платежей', 'Payment currencies'],
  ALLOW_MOCK_PAYMENTS: ['Разрешение тестовых платежей', 'Allow mock payments'],
  PRODAMUS_FORM_URL: ['Платёжная страница Prodamus', 'Prodamus payment page'],
  PRODAMUS_PAYMENT_URL: ['Адрес оплаты Prodamus', 'Prodamus checkout URL'],
  PRODAMUS_SECRET_KEY: ['Ключ подписи Prodamus', 'Prodamus signing key'],
  PRODAMUS_SYS: ['Код интеграции Prodamus', 'Prodamus integration code'],
  PRODAMUS_TEST_MODE: ['Тестовый режим Prodamus', 'Prodamus test mode'],
  STRIPE_SECRET_KEY: ['Секретный ключ Stripe', 'Stripe secret key'],
  STRIPE_WEBHOOK_SECRET: ['Подпись уведомлений Stripe', 'Stripe webhook secret'],
  SMTP_HOST: ['Сервер исходящей почты', 'Outgoing mail server'],
  SMTP_PORT: ['Порт SMTP', 'SMTP port'],
  SMTP_SECURE: ['Защищённое подключение SMTP', 'Secure SMTP connection'],
  SMTP_FROM: ['Отправитель писем', 'Sender address'],
  SMTP_USER: ['Логин SMTP', 'SMTP username'],
  SMTP_PASSWORD: ['Пароль SMTP', 'SMTP password'],
  GRAFANA_ADMIN_USER: ['Логин администратора Grafana', 'Grafana admin login'],
  GRAFANA_ADMIN_PASSWORD: ['Начальный пароль Grafana', 'Grafana initial admin password'],
  PROMETHEUS_PORT: ['Порт Prometheus', 'Prometheus port'],
  PROMETHEUS_RETENTION: ['Срок хранения метрик', 'Metrics retention period'],
  PROMETHEUS_RETENTION_SIZE: ['Объём хранения метрик', 'Metrics storage limit'],
  CRYPTO_PAYMENTS_ENABLED: ['Приём криптовалюты', 'Crypto payments'],
  TON_RECEIVER_ADDRESS: ['Адрес получения USDT в TON', 'USDT receiver on TON'],
  TONCENTER_API_KEY: ['Ключ TON Center', 'TON Center API key'],
  TONCENTER_API_URL: ['Адрес API TON Center', 'TON Center API URL'],
  TON_AUTO_APPROVE: ['Автоподтверждение TON', 'TON auto-approval'],
  TON_INVOICE_TTL_MINUTES: ['Срок оплаты в TON, мин', 'TON invoice lifetime, minutes'],
  NOWPAYMENTS_API_KEY: ['Ключ NOWPayments', 'NOWPayments API key'],
  NOWPAYMENTS_IPN_SECRET: ['Подпись уведомлений NOWPayments', 'NOWPayments IPN secret'],
  NOWPAYMENTS_PAY_CURRENCY: ['Валюта NOWPayments', 'NOWPayments currency'],
  NOWPAYMENTS_API_URL: ['Адрес API NOWPayments', 'NOWPayments API URL'],
  ROBOKASSA_MERCHANT_LOGIN: ['Логин магазина Robokassa', 'Robokassa merchant login'],
  ROBOKASSA_PASSWORD_2: ['Пароль № 2 Robokassa', 'Robokassa password 2'],
  ROBOKASSA_HASH_ALGORITHM: ['Алгоритм подписи Robokassa', 'Robokassa signature algorithm'],
  ROBOKASSA_TEST_MODE: ['Тестовый режим Robokassa', 'Robokassa test mode'],
};

export function describeSetting(row: Parameter | ServerParameter, locale: Locale) {
  const values = row.group === 'custom' ? undefined : copy[row.name];
  const index = locale === 'ru' ? 0 : 1;
  return { title: values?.[index] ?? row.name, hint: values?.[index + 2] ?? ('description' in row ? row.description : '') };
}

export function settingsList(data: Settings, section: Section, search: string, locale: Locale) {
  const query = search.trim().toLowerCase();
  const index = locale === 'ru' ? 0 : 1;
  function matches(row: Parameter | ServerParameter, title: string) {
    if (!query) return true;
    const text = describeSetting(row, locale);
    return [title, text.title, text.hint, row.name, 'envName' in row ? row.envName : ''].join(' ').toLowerCase().includes(query);
  }
  const editable = Object.entries(sections).flatMap(([id, label]) => {
    if (id === 'all' || id === 'environment' || (!query && section !== 'all' && id !== section)) return [];
    const title = label[index];
    const rows = data.items.filter(row => row.group === id && matches(row, title));
    return rows.length ? [{ id, title, rows }] : [];
  });
  const server = Object.entries(serverGroups).flatMap(([id, label]) => {
    if (!query && section !== 'all' && section !== 'environment') return [];
    const title = label[index];
    const rows = data.environment.filter(row => (row.group ?? 'server') === id && matches(row, title));
    return rows.length ? [{ id, title, rows }] : [];
  });
  return { editable, server, count: [...editable, ...server].reduce((n, group) => n + group.rows.length, 0) };
}

export function settingError(code: string, locale: Locale, details?: unknown) {
  const errors: Record<string, [string, string]> = {
    STALE_SETTINGS: ['Другой администратор или сервер уже обновил параметры. Обновите список перед повторным сохранением.', 'Settings have changed. Reload the list before saving again.'],
    INVALID_BALANCE_RANGE: ['Сумма по умолчанию должна находиться между минимальной и максимальной.', 'The default amount must be between the minimum and maximum.'],
    INVALID_SETTINGS: ['Проверьте конфигурацию оплаты и параметры продаж.', 'Check your payment and sales configuration.'],
    INVALID_SETTING: ['Проверьте значение параметра', 'Check the value of'],
    DUPLICATE_SETTING: ['Параметр с таким именем уже существует.', 'This parameter already exists.'],
    RESERVED_SETTING: ['Имя зарезервировано. Для секретов используйте .env.', 'Reserved name. Use .env for secrets.'],
    CUSTOM_LIMIT: ['Достигнут лимит в 100 своих параметров.', 'The limit of 100 custom settings has been reached.'],
    VALIDATION_ERROR: ['Проверьте формат имени и значения.', 'Check the name and value formats.'],
  };
  const error = errors[code]?.[locale === 'ru' ? 0 : 1] ?? (locale === 'ru' ? 'Не удалось сохранить параметры.' : 'Could not save settings.');
  return code === 'INVALID_SETTING' && details && typeof details === 'object' && 'name' in details ? error+' '+String(details.name) : error;
}

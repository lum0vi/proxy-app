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
  environment: { name: string; value: string | null; configured: boolean }[];
}

export const sections = {
  pricing: ['Продажи', 'Sales'],
  routing: ['Маршрутизация', 'Routing'],
  providers: ['Провайдеры', 'Providers'],
  proxy: ['Нагрузка', 'Traffic'],
  notifications: ['Уведомления', 'Alerts'],
  app: ['Приложение', 'Application'],
  custom: ['Свои параметры', 'Custom'],
  environment: ['Окружение', 'Environment'],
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
  CE_PROVISION_GROUPS: ['Группы для автовыпуска', 'Provisioning groups', 'Пары slug:id через запятую, например codex-everywhere:17.', 'Comma-separated slug:id pairs, e.g. codex-everywhere:17.'],
  CE_PROVISION_FREE_SLOTS: ['Запас свободных мест', 'Target free slots'],
  PROVIDER_BALANCE_LOW_USD: ['Порог баланса провайдера, USD', 'Low provider balance, USD'],
  PROVIDER_BALANCE_CHECK_INTERVAL_MS: ['Интервал проверки баланса, мс', 'Balance check interval, ms'],
  PROVIDER_BALANCE_ALERT_REPEAT_HOURS: ['Повтор уведомления, ч', 'Alert repeat interval, hours'],
  ADMIN_ALERT_EMAIL: ['Почта для уведомлений', 'Alert email'],
  KEY_BALANCE_NOTICE_PERCENT: ['Уведомления об остатке, %', 'Remaining balance alerts, %', 'Пороги через запятую, например 20,10,5. Пустое поле отключает письма.', 'Enter thresholds such as 20,10,5. Leave blank to disable.'],
  KEY_EXPIRY_NOTICE_DAYS: ['Напоминания до истечения, дней', 'Days before key expiry', 'Укажите дни через запятую, например 7,3,1. Пустое поле отключает письма.', 'Enter days such as 7,3,1. Leave blank to disable.'],
  PROXY_MAX_ACTIVE_REQUESTS: ['Одновременных запросов', 'Active requests'],
  PROXY_MAX_QUEUED_REQUESTS: ['Запросов в очереди', 'Queued requests'],
  PROXY_CONCURRENCY_WAIT_MS: ['Ожидание в очереди, мс', 'Queue wait, ms'],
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
};

export function describeSetting(row: Parameter, locale: Locale) {
  const values = copy[row.name];
  const index = locale === 'ru' ? 0 : 1;
  return { title: values?.[index] ?? row.name, hint: values?.[index + 2] ?? row.description };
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

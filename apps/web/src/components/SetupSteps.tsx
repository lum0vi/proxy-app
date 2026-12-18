import { Check, ChevronDown, ExternalLink, KeyRound, ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { exampleKey, sampleRequest } from '../lib/setup';
import { clientConfig, configFile, curlCommand, environmentCommand, installCommand, nodeProjectCommand, openConfigCommand, shellName, verifyKeyCommand, type SetupClient, type SetupSystem } from '../lib/setup-guide';
import type { ModelOption } from '../lib/store';
import { usePreferences } from '../lib/preferences';
import { CodeBlock } from './CodeBlock';

export function SetupExternal({ href, children }: { href: string; children: ReactNode }) {
  return <a className="setup-external" href={href} target="_blank" rel="noopener noreferrer">{children}<ExternalLink size={14} aria-hidden="true"/></a>;
}
function Extra({ title, children }: { title: string; children: ReactNode }) {
  return <details className="setup-details"><summary>{title}<ChevronDown size={16} aria-hidden="true"/></summary>{children}</details>;
}

export function SetupSteps({ client, clientName, docs, system, model, origin, download, only }: {
  only?: number | null;
  client: SetupClient; clientName: string; docs: string; system: SetupSystem; model: ModelOption; origin: string; download: ReactNode;
}) {
  const { locale } = usePreferences();
  const t = (ru: string, en: string) => locale === 'ru' ? ru : en;
  const isAgent = ['codex', 'claude', 'opencode'].includes(client);
  const file = configFile(client, system);
  function step(number: number, title: string, children: ReactNode) {
    if (only && only !== number) return null;
    const id = `setup-${client}-${number}`;
    return <section className="setup-step" id={id} data-setup-step={number} aria-labelledby={`${id}-title`}>
      <header><span className="setup-step-number" aria-hidden="true">{String(number).padStart(2, '0')}</span><h3 id={`${id}-title`}>{title}</h3></header>
      <div className="setup-step-content">{children}</div>
    </section>;
  }
  return <>
    {step(1, client === 'node' ? t('Подготовьте Node.js и проект', 'Prepare Node.js and a project') : `${t('Установите ', 'Install ')}${clientName}`, <>
      <p>{t('Если инструмент уже установлен, проверьте версию и переходите дальше.', 'If the tool is already installed, check its version and continue.')}</p>
      <p>{system === 'windows'
        ? t('Откройте «Пуск» → PowerShell (не CMD). Команды ниже рассчитаны на Windows PowerShell 5.1 и PowerShell 7.', 'Open Start → PowerShell (not CMD). These commands support Windows PowerShell 5.1 and PowerShell 7.')
        : system === 'macos'
          ? t('Откройте Terminal через Spotlight (⌘ + пробел → Terminal). Команды предназначены для стандартной оболочки zsh.', 'Open Terminal using Spotlight (⌘ + Space → Terminal). These commands use the default zsh shell.')
          : t('Откройте терминал с bash. В WSL используйте эту вкладку и выполняйте все шаги внутри одной Linux-среды.', 'Open a bash terminal. For WSL, use this tab and run every step inside the same Linux environment.')}</p>
      {client === 'node' && <p>{t('Установите Node.js 24 LTS или новее с npm с официального сайта. После установки откройте новое окно терминала.', 'Install Node.js 24 LTS or newer, with npm, from the official website. Open a new terminal after installation.')}</p>}
      {client === 'opencode' && system === 'windows' && <p>{t('В официальных загрузках выберите CLI для Windows x64 или ARM64, распакуйте архив и поместите opencode.exe в папку Tools\\OpenCode внутри своей домашней папки. Например: C:\\Users\\Anna\\Tools\\OpenCode. Команда ниже добавит её в PATH текущего окна; в новом окне повторите её. Эта конфигурация предназначена для OpenCode 2.', 'In the official downloads, choose the Windows x64 or ARM64 CLI, extract the archive and place opencode.exe in Tools\\OpenCode inside your home folder, for example C:\\Users\\Anna\\Tools\\OpenCode. The command below adds it to this terminal’s PATH; repeat it in each new terminal. This configuration is for OpenCode 2.')}</p>}
      <SetupExternal href={docs}>{t('Официальная установка и требования', 'Official installation and requirements')}</SetupExternal>
      <CodeBlock code={installCommand(client, system)} label={shellName(system)}/>
      {isAgent && <><p>{t('После завершения установки проверьте версию. Если команда не найдена, выполните рекомендации установщика по PATH. Для OpenCode в Windows проверьте папку с opencode.exe и повторите команду PATH выше.', 'After installation, check the version. If the command is not found, follow the installer’s PATH instructions. For OpenCode on Windows, check the folder containing opencode.exe and repeat the PATH command above.')}</p><CodeBlock code={`${client} --version`} label={t('Проверка установки', 'Verify installation')}/></>}
      {client === 'node' && <><p>{t('Создайте отдельную папку примера. Если ksapi-example уже существует, выберите другое имя. В существующем проекте достаточно установить нужный SDK.', 'Create a separate example folder. If ksapi-example already exists, use a different name. In an existing project, just install the required SDK.')}</p><CodeBlock code={nodeProjectCommand(system, model.protocol)} label={shellName(system)}/></>}
      {client === 'codex' && <div className="setup-link-row"><SetupExternal href="https://developers.openai.com/codex/app">{t('Десктопное приложение', 'Desktop app')}</SetupExternal><SetupExternal href="https://marketplace.visualstudio.com/items?itemName=openai.chatgpt">VS Code</SetupExternal></div>}
      {client === 'curl' && <p>{t('В актуальных Windows и macOS curl обычно уже есть. В Linux при отсутствии установите пакет curl через менеджер своего дистрибутива. В Windows всегда используйте curl.exe: имя curl в PowerShell 5.1 может означать другую команду.', 'Current Windows and macOS installations usually include curl. On Linux, install the curl package with your distribution’s package manager if it is missing. On Windows, use curl.exe: curl may be an alias for a different command in PowerShell 5.1.')}</p>}
      {system === 'linux' && <Extra title={t('Не найдены curl или nano', 'curl or nano is missing')}><p>{t('Выберите только команду для своего дистрибутива.', 'Choose only the command for your distribution.')}</p><CodeBlock code="sudo apt update && sudo apt install curl nano" label="Debian / Ubuntu"/><CodeBlock code="sudo dnf install curl nano" label="Fedora"/></Extra>}
    </>)}

    {step(2, t('Скопируйте свой ключ Ksapi', 'Copy your Ksapi key'), <>
      <p>{t('Войдите в кабинет → «Ключи». Выберите активный ключ с положительным балансом, нажмите «Показать» и подтвердите действие паролем, если потребуется. Скопируйте полный ключ, начинающийся с pk_live_.', 'Open your dashboard → Keys. Choose an active key with a positive balance, select Reveal and confirm with your password if requested. Copy the full key starting with pk_live_.')}</p>
      <div className="setup-key-example"><KeyRound size={18}/><code>{exampleKey}</code><span>{t('образец', 'example')}</span></div>
      <p>{t('Если ключей несколько, будет расходоваться баланс именно того, который вы вставите. Проверьте, что выбранная выше модель доступна этому ключу. Если ключа ещё нет, купите его в разделе «Пакеты».', 'If you have multiple keys, requests use the balance of the key you enter. Check that the selected model is available for that key. If you do not have a key yet, purchase one in Packages.')}</p>
      <Link className="button small ghost" to="/dashboard/keys">{t('Перейти к ключам', 'Open your keys')}<ArrowRight size={15}/></Link>
      <p className="setup-caption">{t('Не отправляйте полный ключ в поддержку, не публикуйте его в Git и не вставляйте в код сайта, доступный посетителям.', 'Do not send the full key to support, commit it to Git or put it in browser code accessible to visitors.')}</p>
    </>)}

    {step(3, t('Передайте ключ приложению', 'Provide your key to the client'), <>
      <p>{t('Замените pk_live_YOUR_KEY на полный ключ и выполните блок в терминале. Кавычки оставьте. Вводите только ключ, без слова Bearer: необходимые заголовки уже настроены в примерах.', 'Replace pk_live_YOUR_KEY with your full key and run the block in your terminal. Keep the quotes. Enter only the key, without Bearer: the examples already configure the required headers.')}</p>
      <CodeBlock code={environmentCommand(system, client)} label={shellName(system)}/>
      <div className="setup-callout">{t('Переменная действует в текущем окне терминала. Запускайте клиент из этого же окна. В новом окне или после перезагрузки задайте ключ снова.', 'The variable applies to this terminal session. Launch the client from this same window. Set the key again in a new terminal or after restarting.')}</div>
      {client === 'claude' && <p>{t('Claude Code читает ANTHROPIC_AUTH_TOKEN. Вторая строка передаёт ему тот же ключ; в JSON-конфигурацию секрет добавлять не нужно. Если в прежних настройках env уже записаны ANTHROPIC_AUTH_TOKEN или ANTHROPIC_API_KEY, удалите эти записи, чтобы они не подменяли новый ключ.', 'Claude Code reads ANTHROPIC_AUTH_TOKEN. The second line passes the same key to it; no secret is needed in the JSON configuration. If your previous settings include ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY inside env, remove those entries so they do not override the new key.')}</p>}
      <Extra title={t('Проверить ключ до первого платного запроса', 'Check the key before a paid request')}>
        <p>{t('Запрос /v1/models проверяет доступ и возвращает список моделей. Он не запускает генерацию и не списывает токены. Ожидается HTTP 200 и JSON с массивом data. Эта проверка ещё не гарантирует, что конкретная модель сможет выполнить генерацию.', 'The /v1/models request checks access and lists models. It does not generate content or spend tokens. Expect HTTP 200 and JSON with a data array. This does not yet verify that a particular model can generate a response.')}</p>
        <CodeBlock code={verifyKeyCommand(origin, system)} label={shellName(system)}/>
      </Extra>
      {client === 'codex' && <GuiEnvironment system={system}/>}
    </>)}

    {step(4, client !== 'curl' ? t('Сохраните настройки подключения', 'Save the connection settings') : t('Проверьте адрес и модель', 'Check the endpoint and model'), <>
      {client !== 'curl' ? <>
        <p>{client === 'node'
          ? t('В папке примера создайте index.mjs. Расширение .mjs позволяет использовать import и await без настройки TypeScript. Сохраните код ниже.', 'Create index.mjs in the example folder. The .mjs extension supports import and await without setting up TypeScript. Save the code below.')
          : t('Откройте пользовательский файл по указанному пути. Команды создадут папку и пустой файл, если их ещё нет, и сделают резервную копию существующих настроек.', 'Open the user configuration file at this path. These commands create the folder and an empty file if needed, and back up any existing configuration.')}</p>
        <div className="setup-file-path"><span>{t('Файл', 'File')}</span><code>{file.path}</code></div>
        <CodeBlock code={openConfigCommand(client, system)} label={shellName(system)}/>
        <p>{system === 'windows' ? t('В Блокноте вставьте настройки и сохраните Ctrl+S. Имя должно остаться точным, без добавленного .txt; кодировка — UTF-8.', 'Paste the settings into Notepad and save with Ctrl+S. Keep the exact filename, without an added .txt extension; use UTF-8.')
          : system === 'macos' ? t('В TextEdit используйте обычный текст (Format → Make Plain Text), сохраните ⌘S и сохраните исходное расширение файла.', 'In TextEdit, use plain text (Format → Make Plain Text), save with ⌘S and retain the original file extension.')
            : t('В nano вставьте текст, нажмите Ctrl+O, Enter для сохранения, затем Ctrl+X для выхода.', 'In nano, paste the text, press Ctrl+O then Enter to save, and Ctrl+X to exit.')}</p>
        {client === 'codex' && <div className="setup-callout">{t('В существующем TOML обновите model, model_provider и web_search в корне файла — до первого [раздела]. Затем добавьте или обновите [model_providers.ksapi]. Не создавайте повторные параметры или два одноимённых раздела.', 'In an existing TOML file, update model, model_provider and web_search at the top level, before the first [section]. Then add or update [model_providers.ksapi]. Do not duplicate settings or sections.')}</div>}
        {(client === 'claude' || client === 'opencode') && <p>{t('Если файл уже заполнен, объедините показанные поля с существующим JSON. Не вставляйте второй объект после закрывающей скобки и не удаляйте чужие настройки.', 'If the file already has settings, merge these fields into the existing JSON. Do not append a second object after the closing brace or remove other settings.')}</p>}
        <CodeBlock code={clientConfig(origin, model, client)} label={file.fileName} highlight/>
        {download}
        <p className="setup-caption">{t('В скачиваемом файле нет вашего API-ключа. Переносите его по пути выше; существующий файл сначала объедините с новыми настройками.', 'The download contains no API key. Place it at the path above; merge with existing settings before replacing a file.')}</p>
        {client === 'claude' && <p>{t('В этом примере Opus, Sonnet и Haiku направлены на выбранную модель, чтобы клиент не запрашивал недоступные вашему ключу модели. Все три псевдонима используют указанный ID.', 'This example maps Opus, Sonnet and Haiku to your selected model so the client does not request models unavailable to your key. All three aliases use the specified ID.')}</p>}
        {isAgent && <Extra title={t('Если у вас нестандартная папка настроек', 'If your configuration directory is customized')}><p>{client === 'codex'
          ? t('Путь выше — стандартный. Если установлен CODEX_HOME, используйте config.toml внутри этой папки. Настройки проекта .codex/config.toml и параметры запуска могут переопределять пользовательские настройки.', 'This is the default path. If CODEX_HOME is set, use config.toml in that directory. Project .codex/config.toml and command-line options can override user settings.')
          : client === 'claude'
            ? t('Если установлен CLAUDE_CONFIG_DIR, файл settings.json находится в этой папке. Проверьте также настройки проекта и политики организации.', 'If CLAUDE_CONFIG_DIR is set, settings.json is in that directory. Also check project settings and organization policies.')
            : t('Если настроены XDG_CONFIG_HOME или OPENCODE_CONFIG, используйте выбранный вами путь. Конфигурация проекта может переопределять пользовательскую. Формат выше — для OpenCode 2; настройки версии 1 отличаются.', 'If XDG_CONFIG_HOME or OPENCODE_CONFIG is configured, use your custom path. Project configuration can override user settings. This format is for OpenCode 2; version 1 uses different settings.')}</p></Extra>}
      </> : <>
        <div className="setup-file-path"><span>POST</span><code>{sampleRequest(origin, model).url}</code></div>
        <p>{t('В следующем шаге уже подставлены выбранная модель и нужный формат API. Ключ берётся из переменной окружения. В Windows блок временно записывает JSON в UTF-8, отправляет его через curl.exe и удаляет временный файл — это сохраняет кавычки и кириллицу.', 'The next step uses the selected model and its API format. The key comes from the environment variable. On Windows, the block writes a temporary UTF-8 JSON file, sends it using curl.exe and removes it, preserving quotes and non-ASCII text.')}</p>
      </>}
      {model.protocol === 'VIDEOS' && <div className="setup-callout">{t('Видео создаётся асинхронно. Для curl замените REPLACE_WITH_A_UNIQUE_REQUEST_ID новым уникальным ID для нового ролика и сохраните его. При повторе оборвавшегося запроса используйте тот же ID и те же параметры. Сохраните ID задачи из ответа. Повторный запуск Node.js-примера создаёт новую задачу.', 'Video generation is asynchronous. For curl, replace REPLACE_WITH_A_UNIQUE_REQUEST_ID with a new unique ID for a new video, and keep it. Retry an interrupted request with the same ID and parameters. Save the job ID from the response. Running the Node.js example again creates a new job.')} <Link to="/docs#media">{t('Статус и скачивание видео', 'Video status and downloads')}</Link></div>}
    </>)}

    {step(5, t('Отправьте первый запрос', 'Send your first request'), <>
      <p>{isAgent ? t('Вернитесь в то же окно терминала, где задали ключ. Перейдите в папку своего проекта и выполните команду. Если клиент был запущен раньше, завершите его и запустите снова.', 'Return to the terminal where you set the key. Open your project directory and run this command. If the client was already running, close it and start it again.')
        : client === 'node' ? t('Оставаясь в папке примера и в том же терминале с ключом, запустите файл.', 'From the example folder and the same terminal with your key, run the file.')
          : t('Скопируйте блок целиком в терминал, где задан ключ. Не добавляйте пробелы после символов переноса строк.', 'Copy the entire block into the terminal where your key is set. Do not add spaces after line-continuation characters.')}</p>
      <CodeBlock code={client === 'curl' ? curlCommand(origin, model, system) : client === 'node' ? 'node index.mjs' : client} label={shellName(system)}/>
      {isAgent && <><p>{client === 'opencode' ? t('В OpenCode откройте /models и выберите Ksapi → нужную модель. Затем отправьте:', 'In OpenCode, open /models and select Ksapi → your model. Then send:') : t('Проверьте выбранную модель в клиенте и отправьте:', 'Check the selected model in the client and send:')}</p><CodeBlock code={t('Объясни, что такое API, в одном предложении. Не читай и не изменяй файлы.', 'Explain what an API is in one sentence. Do not read or change any files.')} label={t('Тестовое сообщение', 'Test message')}/></>}
      <div className="setup-success"><Check size={20} aria-hidden="true"/><div>
        <strong>{t('Что должно получиться', 'Expected result')}</strong>
        <p>{model.protocol === 'VIDEOS'
          ? client === 'node' ? t('В терминале появится ID задачи, а после успешного завершения рядом с index.mjs сохранится video.mp4.', 'The terminal prints the job ID; on successful completion, video.mp4 is saved next to index.mjs.')
            : t('Ответ содержит ID задачи видео. Создание задачи ещё не означает, что ролик готов: проверьте её статус перед скачиванием.', 'The response includes the video job ID. Creating the job does not mean the video is ready; check its status before downloading.')
          : model.protocol === 'IMAGES' ? t('Ответ содержит данные изображения или ссылку на него — в зависимости от модели и формата ответа.', 'The response contains image data or a URL, depending on the model and response format.')
            : client === 'curl' ? t('В терминале появится HTTP 200 и поток событий SSE с частями ответа модели.', 'The terminal shows HTTP 200 and a stream of SSE events containing the model’s response.')
              : t('В клиенте или терминале появится ответ модели на тестовое сообщение.', 'The model’s reply to your test message appears in the client or terminal.')}</p>
        <p>{t('Генерация оплачивается по тарифу выбранной модели. Расход проверьте в кабинете на странице своего ключа.', 'Generation is billed at the selected model’s rate. Check usage on your key’s page in the dashboard.')}</p>
      </div></div>
    </>)}
  </>;
}

function GuiEnvironment({ system }: { system: SetupSystem }) {
  const { locale } = usePreferences();
  const t = (ru: string, en: string) => locale === 'ru' ? ru : en;
  return <Extra title={t('Codex App и VS Code: как передать переменную', 'Codex App and VS Code: passing the environment')}>
    <p>{t('Конфигурация одна, но окружение терминала не передаётся автоматически уже запущенному приложению. Полностью завершите приложение и его фоновые процессы перед повторным запуском.', 'The configuration is shared, but a terminal’s environment is not automatically passed to an already running app. Fully quit the app and its background processes before relaunching it.')}</p>
    {system === 'windows' ? <><p>{t('Для запуска из меню «Пуск» сохраните ключ как пользовательскую переменную Windows. Затем выйдите из учётной записи Windows и войдите снова. Значение сохранится после перезагрузки.', 'For launching from Start, save the key as a Windows user environment variable. Then sign out of Windows and sign in again. The value persists after reboot.')}</p><CodeBlock code={'[Environment]::SetEnvironmentVariable("KSAPI_API_KEY", $env:KSAPI_API_KEY, "User")'} label="PowerShell"/></>
      : system === 'macos' ? <><p>{t('Для запуска из Dock передайте уже заданный ключ окружению текущего сеанса macOS. После этого снова откройте приложение. После выхода из macOS или перезагрузки повторите шаг с ключом и эту команду.', 'For launching from the Dock, pass the key you already set to the current macOS login session. Then reopen the app. After logging out or restarting, repeat the key step and this command.')}</p><CodeBlock code={'launchctl setenv KSAPI_API_KEY "$KSAPI_API_KEY"'} label="Terminal · macOS"/></>
        : <p>{t('Запуск через меню рабочего стола может использовать другое окружение. Для этой инструкции используйте CLI или запускайте редактор из терминала с установленным ключом.', 'Your desktop launcher may use a different environment. For this guide, use the CLI or launch your editor from the terminal with the key set.')}</p>}
    <p>{t('VS Code можно запустить командой ниже из того же терминала. Сначала полностью закройте все его окна. Команда code должна быть установлена в PATH. В Remote SSH, WSL и dev container переменную и настройки нужно задать внутри той среды, где работает расширение.', 'You can start VS Code with the command below from the same terminal. Fully close every VS Code window first. The code command must be on PATH. With Remote SSH, WSL or a dev container, set the variable and configuration inside the environment running the extension.')}</p>
    <CodeBlock code="code ." label={shellName(system)}/>
  </Extra>;
}

export function SetupTroubleshooting({ client, system }: { client: SetupClient; system: SetupSystem }) {
  const { locale } = usePreferences();
  const t = (ru: string, en: string) => locale === 'ru' ? ru : en;
  const items = [
    [t('401 · Ключ не принят', '401 · Key rejected'), t('Скопируйте полный pk_live_… из кабинета, уберите пробелы и переносы. Убедитесь, что заменили образец и запускаете клиент из терминала с нужной переменной.', 'Copy the complete pk_live_… key from the dashboard, removing spaces and line breaks. Replace the placeholder and launch from the terminal with the correct variable.')],
    [t('402 · Недостаточно средств', '402 · Insufficient balance'), t('Проверьте доступный остаток именно у используемого ключа: часть средств может быть зарезервирована активными запросами. Пополните этот ключ или уменьшите размер запроса и лимит ответа.', 'Check the available balance of the key you are using: active requests may reserve part of it. Top up that key or reduce the request size and output limit.')],
    [t('403 · Ключ неактивен', '403 · Key inactive'), t('Проверьте статус и срок действия ключа в кабинете. При блокировке аккаунта обратитесь в поддержку.', 'Check the key’s status and expiration in your dashboard. Contact support if your account is suspended.')],
    [t('404 · Модель или адрес не найдены', '404 · Model or endpoint not found'), t('Сверьте ID модели с кабинетом и /v1/models. Модель должна поддерживать выбранный API: Codex — Responses, Claude Code — Messages. Не добавляйте /v1 второй раз и не используйте localhost для публичного сервиса.', 'Match the model ID to your dashboard and /v1/models. The model must support the client’s API: Responses for Codex, Messages for Claude Code. Do not add /v1 twice or use localhost for the public service.')],
    [t('429 · Слишком много запросов', '429 · Too many requests'), t('Дождитесь завершения активного запроса и повторите позже. Уменьшите параллельность клиента; частые автоматические повторы не освобождают лимит.', 'Wait for active requests to finish and retry later. Reduce client concurrency; repeated automatic retries do not free up capacity.')],
    [t('5xx · Сервис временно недоступен', '5xx · Service temporarily unavailable'), t('Проверьте статус API и повторите позже. Если сбой повторяется, отправьте в поддержку время запроса и Request ID. Для видео не создавайте новый запрос, пока не проверили статус предыдущей задачи.', 'Check API status and retry later. If it persists, send support the request time and Request ID. For video, check the previous job before creating another one.')],
    [t('Как сменить модель?', 'How do I change models?'), t('Выберите другую доступную модель выше, обновите конфигурацию или код и перезапустите клиент. В OpenCode используйте /models после обновления списка моделей в конфигурации.', 'Choose another available model above, update the configuration or code and restart the client. In OpenCode, use /models after updating its configured model list.')],
    [t('Клиент не видит ключ или использует другой аккаунт', 'Key not found or the wrong account is used'), t('Настройка переменной не меняет уже работающий процесс. Полностью закройте клиент, повторите шаг 3 и запустите его из этого терминала. Проверьте настройки проекта: они могут переопределять пользовательский файл.', 'Setting a variable does not update an existing process. Fully quit the client, repeat step 3 and launch from that terminal. Project settings may override your user configuration.')],
    [t('Не удаётся подключиться / ошибка сертификата', 'Connection or certificate error'), t('Проверьте адрес, интернет, системное время, VPN и настройки прокси. Откройте страницу статуса API. Не отключайте проверку TLS и не передавайте ключ на похожие домены. Если ошибка сохраняется, напишите нам.', 'Check the endpoint, internet access, system clock, VPN and proxy settings. Open the API status page. Keep TLS verification enabled and do not send your key to lookalike domains. Contact us if the error persists.')],
  ];
  if (system === 'windows') items.push([t('npm.ps1 / выполнение сценариев запрещено', 'npm.ps1 / script execution disabled'), t('Для npm используйте npm.cmd, как в примере. Не отключайте системную политику безопасности ради установки. Если корпоративная политика блокирует установщик клиента, используйте официальный пакет или обратитесь к администратору.', 'Use npm.cmd as shown in the example. Do not disable system security policy to install a tool. If organizational policy blocks an installer, use the official package or ask your administrator.')]);
  if (client === 'codex') items.push([t('Codex предлагает войти через ChatGPT', 'Codex asks for ChatGPT sign-in'), t('Проверьте model_provider = "ksapi", раздел model_providers.ksapi и переменную KSAPI_API_KEY. Этот способ подключения использует ключ Ksapi. Не отправляйте его в форму входа OpenAI; подписка ChatGPT не пополняет баланс Ksapi.', 'Check model_provider = "ksapi", the model_providers.ksapi section and KSAPI_API_KEY. This setup uses a Ksapi key. Do not submit it to an OpenAI login form; a ChatGPT subscription does not fund Ksapi.')]);
  return <section className="setup-troubleshooting"><h3>{t('Если что-то пошло не так', 'If something goes wrong')}</h3>
    <p>{t('Начните с кода ошибки. Во многих случаях достаточно проверить ключ, адрес и выбранную модель.', 'Start with the error code. Checking the key, endpoint and model often resolves the issue.')}</p>
    {items.map(([title, body]) => <Extra title={title!} key={title}><p>{body}</p></Extra>)}
    <SetupExternal href="/health/serving">{t('Статус API', 'API status')}</SetupExternal>
  </section>;
}

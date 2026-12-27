import { ArrowRight, Braces, Code2, Download, LifeBuoy, MessageSquare, MessageSquareCode, Monitor, Terminal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { defaultModel, exampleModels } from '../lib/setup';
import { acceptsClient, clientConfig, configFile, setupOrigin, shellName, type SetupClient, type SetupSystem } from '../lib/setup-guide';
import type { ModelOption } from '../lib/store';
import { usePreferences } from '../lib/preferences';
import { SetupSteps, SetupTroubleshooting, SetupExternal } from './SetupSteps';
import { supportTelegram } from './Support';
import { useAppOrigin } from '../lib/useAppOrigin';

const clients = [
  { id: 'codex', name: 'Codex', note: 'CLI · App · VS Code', icon: Monitor, docs: 'https://learn.chatgpt.com/docs/cli' },
  { id: 'claude', name: 'Claude Code', note: 'Anthropic Messages', icon: MessageSquareCode, docs: 'https://code.claude.com/docs/en/setup' },
  { id: 'opencode', name: 'OpenCode', note: 'OpenCode 2', icon: Code2, docs: 'https://opencode.ai/docs/' },
  { id: 'curl', name: 'curl', note: 'HTTP · SSE', icon: Terminal, docs: 'https://curl.se/docs/' },
  { id: 'node', name: 'Node.js', note: 'OpenAI · Anthropic · Google', icon: Braces, docs: 'https://nodejs.org/en/download' },
] as const;
const systems: { id: SetupSystem; name: string }[] = [
  { id: 'windows', name: 'Windows' }, { id: 'macos', name: 'macOS' }, { id: 'linux', name: 'Linux' },
];
const optionId = (model: ModelOption) => `${model.protocol}/${model.model}`;

interface ClientSetupProps {
  models?: ModelOption[];
  allowExamples?: boolean;
  onChoose?: (step: 'client' | 'system') => void;
}

export function ClientSetup({ models = [], allowExamples = true, onChoose }: ClientSetupProps) {
  const { locale } = usePreferences();
  const t = (ru: string, en: string) => locale === 'ru' ? ru : en;
  const [active, setActive] = useState<SetupClient | 'chat'>('codex');
  const [system, setSystem] = useState<SetupSystem>('linux');
  const [selectedModel, setSelectedModel] = useState('');
  const origin = setupOrigin(useAppOrigin());
  useEffect(() => {
    setActive(window.location.hash === '#setup-chat-1' ? 'chat' : clients.find(({ id }) => window.location.hash.startsWith(`#setup-${id}-`))?.id ?? 'codex');
    if (window.location.pathname === '/setup') setSelectedModel(new URLSearchParams(window.location.search).get('model') ?? '');
    setSystem(/Windows/i.test(navigator.userAgent) ? 'windows' : /Mac/i.test(navigator.userAgent) ? 'macos' : 'linux');
  }, []);
  const examples = models.length === 0;
  const modelList = [...new Map((examples && allowExamples ? exampleModels : models).map(model => [optionId(model), model])).values()];
  const availableClients = clients.filter(({ id }) => modelList.some(({ protocol }) => acceptsClient(id, protocol)));
  const showChat = !onChoose && modelList.some(({ protocol }) => protocol !== 'IMAGES' && protocol !== 'VIDEOS');
  const chat = active === 'chat' && showChat;
  const client = availableClients.find(({ id }) => active === id) ?? availableClients[0];
  if (!client) return <div className="panel">{t('Для этого ключа сейчас нет моделей для подключения.', 'This key currently has no models available for setup.')}</div>;
  const choices = modelList.filter(({ protocol }) => acceptsClient(client.id, protocol));
  const model = choices.find(choice => optionId(choice) === selectedModel) ?? choices.find(choice => choice.model === defaultModel) ?? choices[0]!;

  return <div className="client-setup">
    <div className="client-pickers" role="group" aria-label={t('Приложение', 'Client')} data-tour-target="client">
      {availableClients.map(({ id, name, note, icon: Icon }) => <button key={id} type="button" onClick={() => { setActive(id); onChoose?.('client'); }} aria-pressed={!chat && id === client.id}>
        <Icon size={20} aria-hidden="true"/><span><strong>{name}</strong><small>{note}</small></span>
      </button>)}
      {showChat && <button type="button" aria-pressed={chat} onClick={() => setActive('chat')}>
        <MessageSquare size={20} aria-hidden="true"/><span><strong>AI Chat</strong><small>{t('В браузере', 'In your browser')}</small></span>
      </button>}
    </div>
    {chat ? <ChatGuide/> : <>
    <div className="setup-intro">
      <span className="setup-eyebrow">{t('ОТ УСТАНОВКИ ДО ПЕРВОГО ОТВЕТА', 'FROM INSTALL TO YOUR FIRST RESPONSE')}</span>
      <h2>{t('Подключение к ', 'Connect with ')}{client.name}</h2>
      <p>{t('Выберите свою систему. Команды, пути и конфигурация ниже обновятся автоматически.', 'Choose your system. Commands, paths and configuration below update automatically.')}</p>
      <div className="setup-controls">
        <div><span className="setup-control-label">{t('Операционная система', 'Operating system')}</span>
          <div className="setup-systems" role="group" aria-label={t('Операционная система', 'Operating system')} data-tour-target="system">
            {systems.map(({ id, name }) => <button type="button" key={id} aria-pressed={system === id} onClick={() => { setSystem(id); onChoose?.('system'); }}>{name}</button>)}
          </div>
        </div>
        <label className="field"><span>{t('Модель', 'Model')}</span><select value={optionId(model)} onChange={event => setSelectedModel(event.target.value)}>
          {choices.map(choice => <option key={optionId(choice)} value={optionId(choice)}>{choice.model} · {choice.protocol}</option>)}
        </select></label>
      </div>
      <div className="setup-context"><span><Terminal size={14} aria-hidden="true"/>{shellName(system)}</span><span>API <code>{origin}</code></span></div>
      {examples && <p className="setup-notice">{t('Показаны примеры моделей: каталог ещё не загружен или пуст. Перед запросом проверьте доступность модели для своего ключа в кабинете или через /v1/models.', 'These are example models: the catalog is empty or has not loaded. Check your key’s models in the dashboard or through /v1/models before sending a request.')}</p>}
    </div>
    <ConnectionGuide key={client.id} client={client} system={system} model={model} origin={origin}/>
    </>}
  </div>;
}

function ChatGuide() {
  const { locale } = usePreferences();
  const t = (ru: string, en: string) => locale === 'ru' ? ru : en;
  useEffect(() => {
    if (window.location.hash === '#setup-chat-1') document.getElementById('setup-chat-1')?.scrollIntoView({ behavior: 'instant' });
  }, []);
  return <section className="setup-intro chat-guide" id="setup-chat-1">
    <h2>{t('Подключение к AI Chat', 'Connect to AI Chat')}</h2>
    <ol>
      <li>{t('Откройте AI Chat. В правом верхнем углу нажмите «Вставить ключ». На телефоне нажмите значок ключа.', 'Open AI Chat. Click “Paste key” at the top right or tap the key icon on mobile.')}</li>
      <li>{t('Выберите активный ключ из списка и нажмите «Сохранить». Чат запомнит выбор в этом браузере.', 'Choose an active key and click “Save”. Chat will remember it in this browser.')}</li>
      <li>{t('Создайте новый диалог, выберите семейство и модель, затем отправьте сообщение.', 'Start a new conversation, choose a family and model, then send a message.')}</li>
    </ol>
    <figure>
      <div><img src="/ai-chat-setup.png" width="1920" height="955" alt={t('Кнопка «Вставить ключ» рядом с «Пополнить баланс» вверху AI Chat', 'The Paste key button next to Top up balance in AI Chat')}/></div>
    </figure>
    <Link className="button" to="/dashboard/chat?from=%2Fsetup">{t('Открыть AI Chat', 'Open AI Chat')}<ArrowRight size={16}/></Link>
  </section>;
}

function ConnectionGuide({ client, system, model, origin }: { client: (typeof clients)[number]; system: SetupSystem; model: ModelOption; origin: string }) {
  const { locale } = usePreferences();
  const t = (ru: string, en: string) => locale === 'ru' ? ru : en;
  const root = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(1);
  const [walk, setWalk] = useState(false);
  const prefix = `setup-${client.id}`;
  const steps = [t('Установка', 'Install'), t('Ваш ключ', 'Your key'), t('Авторизация', 'Authentication'), t('Настройки', 'Configuration'), t('Первый запрос', 'First request')];
  const config = clientConfig(origin, model, client.id);
  const file = configFile(client.id, system);

  useEffect(() => {
    // This guide is loaded lazily; its target may not exist when the route scrolls.
    const target = document.getElementById(window.location.hash.slice(1));
    if (target && root.current?.contains(target)) target.scrollIntoView({ behavior: 'instant' });
    if (walk) return;
    const observer = new IntersectionObserver(entries => {
      const visible = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]) setCurrent(Number((visible[0].target as HTMLElement).dataset.setupStep));
    }, { rootMargin: '-10% 0px -65% 0px' });
    root.current?.querySelectorAll('[data-setup-step]').forEach(section => observer.observe(section));
    return () => observer.disconnect();
  }, [walk]);

  function go(number: number) {
    setCurrent(number);
    window.history.replaceState(window.history.state, '', '#' + prefix + '-' + number);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('.setup-mode')?.focus());
  }

  function download() {
    const url = URL.createObjectURL(new Blob([config + '\n'], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = file.fileName; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="setup-guide-layout" ref={root}>
    <aside className="setup-progress">
      <nav aria-label={t('Этапы подключения', 'Setup steps')}>
        <span className="setup-eyebrow">{t('ПОШАГОВО', 'STEP BY STEP')}</span>
        {steps.map((label, index) => <a key={index} href={`#${prefix}-${index + 1}`}
          onClick={e => { if (walk) { e.preventDefault(); go(index + 1); } }} aria-current={current === index + 1 ? 'step' : undefined}>
          <span>{String(index + 1).padStart(2, '0')}</span>{label}
        </a>)}
      </nav>
      <a className="setup-help-link" href={supportTelegram.href} target="_blank" rel="noopener noreferrer"><LifeBuoy size={17}/>{t('Помочь с подключением?', 'Need setup help?')}</a>
    </aside>
    <div className="setup-steps">
      <div className="setup-mode" tabIndex={-1}>
        <span aria-live="polite">{t('Шаг ', 'Step ')}{current} / {steps.length} · {steps[current - 1]}</span>
        <button className="button small ghost" onClick={() => { go(current); setWalk(!walk); }}>
          {walk ? t('Показать все шаги', 'Show all steps') : t('По одному шагу', 'One step at a time')}
        </button>
      </div>
      <SetupSteps only={walk ? current : null} client={client.id} clientName={client.name} docs={client.docs} system={system} model={model} origin={origin}
        download={<button type="button" className="button small ghost" onClick={download}><Download size={15}/>{t('Скачать ', 'Download ')}{file.fileName}</button>}/>
      {walk && <div className="setup-walk">
        <button className="button ghost" disabled={current === 1} onClick={() => go(current - 1)}>{t('Назад', 'Back')}</button>
        {current < steps.length ? <button className="button" onClick={() => go(current + 1)}>{t('Далее', 'Next')} · {steps[current]}<ArrowRight size={16}/></button>
          : <a className="button" href="/dashboard/usage">{t('Проверить расход', 'Check usage')}<ArrowRight size={16}/></a>}
      </div>}
      <SetupTroubleshooting client={client.id} system={system}/>
      <div className="setup-support"><LifeBuoy size={25}/><div><h3>{t('Поможем подключиться', 'Let us help you connect')}</h3><p>{t('Напишите название клиента, ОС и текст ошибки без ключа. Если есть Request ID, приложите его.', 'Send the client name, operating system and error message without the key. Include the Request ID if available.')}</p></div><a className="button small ghost" href={supportTelegram.href} target="_blank" rel="noopener noreferrer">{supportTelegram.handle}<ArrowRight size={15}/></a></div>
      <p className="setup-sources">{t('Документация клиентов: ', 'Client documentation: ')}<SetupExternal href={client.docs}>{client.name}</SetupExternal>{client.id === 'codex' && <SetupExternal href="https://developers.openai.com/codex/config-reference">config.toml</SetupExternal>}{client.id === 'claude' && <SetupExternal href="https://code.claude.com/docs/en/model-config">{t('Модели', 'Models')}</SetupExternal>}{client.id === 'opencode' && <SetupExternal href="https://opencode.ai/docs/providers/">{t('Подключение API', 'API configuration')}</SetupExternal>}</p>
    </div>
  </div>;
}

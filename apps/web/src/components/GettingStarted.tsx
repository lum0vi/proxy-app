import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ArrowUpRight, Bot, CheckCircle2, KeyRound, LockKeyhole, Mail, UserRound, X } from 'lucide-react';
import { usePreferences } from '../lib/preferences';
import type { SetupClient } from '../lib/setup-guide';
import './getting-started.css';

const clients = [
  { id: 'chat', name: 'AI Chat', code: 'API Key' },
  { id: 'codex', name: 'Codex', code: 'KSAPI_API_KEY' },
  { id: 'claude', name: 'Claude Code', code: 'ANTHROPIC_AUTH_TOKEN' },
  { id: 'opencode', name: 'OpenCode', code: 'options.apiKey' },
  { id: 'curl', name: 'curl', code: 'Authorization: Bearer' },
  { id: 'node', name: 'Node.js', code: 'process.env.KSAPI_API_KEY' },
] as const satisfies readonly { id: SetupClient | 'chat'; name: string; code: string }[];

const chatUrl = '/dashboard/chat?from=%2F';
const demoKey = 'pk_live_••••••••';

export function GettingStarted() {
  const ru = usePreferences().locale === 'ru';
  const t = (a: string, b: string) => ru ? a : b;
  const [index, setIndex] = useState(0);
  const [client, setClient] = useState<typeof clients[number]>(clients[0]);
  const guide = useRef<HTMLDialogElement>(null);
  const steps = [
    { title: t('Регистрация', 'Registration'), hint: t('Создайте аккаунт KsApi.', 'Create a KsApi account.'),
      description: t('Укажите почту, придумайте пароль и подтвердите адрес кодом из письма.', 'Enter your email, choose a password and verify your address with the emailed code.'),
      action: t('Зарегистрироваться', 'Sign up'), to: '/register' },
    { title: t('Получение API-ключа', 'Get an API key'), hint: t('Получите доступ к AI-моделям.', 'Get access to AI models.'),
      description: t('Выберите баланс и скопируйте API-ключ из кабинета. Храните его как пароль.', 'Choose a balance and copy the API key from your dashboard. Keep it safe like a password.'),
      action: t('Мои ключи', 'My keys'), to: '/dashboard/keys' },
    { title: t('Подключение', 'Connect'), hint: t('Настройте удобный инструмент.', 'Set up your preferred tool.'),
      description: t('Выберите инструмент и добавьте API-ключ в его настройки.', 'Choose a tool and add your API key in its settings.'),
      action: t('Открыть инструкцию', 'View guide'), to: client.id === 'chat' ? null : '/setup#setup-' + client.id + '-1' },
    { title: t('Первый запрос', 'First request'), hint: t('Начните работу с AI.', 'Start using AI.'),
      description: t('Отправьте запрос к выбранной модели. Проверьте статус ответа и списание в разделе «Расход».', 'Send a request to your chosen model. Check the response status and cost in Usage.'),
      action: t('Проверить расход', 'Check usage'), to: '/dashboard/usage' },
  ] as const;
  const openGuide = () => guide.current?.showModal();
  const connectLabel = steps[2].action + ' · ' + client.name;
  const terminal = <>
    <span>{client.name} · {t('Подключение', 'Connection')}<ArrowUpRight size={18}/></span>
    <code>{client.code} <b>{demoKey}</b></code>
    <small><CheckCircle2 size={15}/>{t('Подключено', 'Connected')}</small>
  </>;

  return <section className="journey store-section" id="how" aria-labelledby="how-title">
    <header className="store-section-heading centered"><div>
      <span className="journey-label">{t('Быстрый старт', 'Quick start')}</span>
      <h2 id="how-title">{t('От регистрации до первого ответа', 'From sign-up to your first reply')}</h2>
      <p>{t('Начните работу с ведущими AI-моделями за четыре шага.', 'Get started with leading AI models in four steps.')}</p>
    </div></header>
    <div className="journey-layout">
      <ol className="journey-steps">
        {steps.map(({ title, hint, description, action, to }, i) => <li key={i}>
          <button type="button" aria-current={index === i ? 'step' : undefined} aria-controls="journey-preview" onClick={() => setIndex(i)}>
            <span className="journey-number">0{i + 1}</span>
            <strong>{title}</strong>
            <span className="journey-description">{index === i ? description : hint}</span>
          </button>
          {index === i && (to
            ? <Link className="journey-action" to={to}>{action}<ArrowRight size={15}/></Link>
            : <button className="journey-action" type="button" onClick={openGuide}>{action}<ArrowRight size={15}/></button>)}
        </li>)}
      </ol>
      <div className="journey-preview" id="journey-preview">
        <span className="journey-counter" aria-live="polite">{t('Шаг', 'Step')} 0{index + 1} / 04</span>
        <div className="journey-stage" key={index}>
          {index === 0 && <Link className="journey-form" to={steps[0].to} aria-label={steps[0].action}>
            <UserRound size={32}/>
            <strong>{t('Создайте аккаунт', 'Create your account')}</strong>
            <span className="journey-field"><Mail size={17}/><span>hello@example.com</span></span>
            <span className="journey-field"><LockKeyhole size={17}/><span>••••••••••</span></span>
            <span className="journey-submit">{t('Регистрация', 'Sign up')}<ArrowRight size={17}/></span>
          </Link>}
          {index === 1 && <>
            <Link className="journey-pass" to={steps[1].to} aria-label={steps[1].action}>
              <span><KeyRound size={36}/>KsApi</span>
              <small>API ACCESS</small><code>{demoKey}</code>
            </Link>
            <div className="journey-key-info">
              <strong>{t('Ваш API-ключ', 'Your API key')}</strong><code>{demoKey}</code>
              <small><CheckCircle2 size={15}/>{t('Ключ готов к использованию', 'Your key is ready')}</small>
            </div>
          </>}
          {index === 2 && <>
            <div className="journey-clients" role="group" aria-labelledby="journey-clients-title">
              <strong id="journey-clients-title">{t('Где будете работать?', 'Where will you work?')}</strong>
              {clients.map(item => <button key={item.id} type="button" aria-pressed={client.id === item.id} onClick={() => setClient(item)}>{item.name}</button>)}
            </div>
            {steps[2].to
              ? <Link className="journey-terminal" aria-label={connectLabel} to={steps[2].to}>{terminal}</Link>
              : <button className="journey-terminal" aria-label={connectLabel} type="button" onClick={openGuide}>{terminal}</button>}
          </>}
          {index === 3 && <>
            <Link className="journey-chat" to={chatUrl} aria-label={t('Открыть AI Chat', 'Open AI Chat')}>
              <span>{t('Привет! Расскажи о себе.', 'Hello! Tell me about yourself.')}</span>
              <div>
                <strong><Bot size={21}/>{t('AI-ассистент', 'AI assistant')}<ArrowUpRight size={18}/></strong>
                <p>{t('Привет! Я помогу тебе с учёбой, работой и новыми идеями.', 'Hi! I can help you study, work and explore new ideas.')}</p>
              </div>
            </Link>
            <Link to={steps[3].to} className="journey-stats">
              <strong>{t('Статистика запроса', 'Request details')}</strong>
              <span>{t('Статус', 'Status')}<b>200 OK</b></span>
              <span>{t('Расход', 'Usage')}<b>{t('Зафиксирован', 'Recorded')}</b></span>
            </Link>
          </>}
        </div>
        <div className="journey-controls">
          <button type="button" aria-label={t('Предыдущий шаг', 'Previous step')} disabled={!index} onClick={() => setIndex(index - 1)}><ArrowLeft size={17}/></button>
          {steps.map(({ title }, i) => <button type="button" className="journey-dot" key={i} aria-label={title} aria-current={index === i ? 'step' : undefined} onClick={() => setIndex(i)}/>)}
          <button type="button" aria-label={t('Следующий шаг', 'Next step')} disabled={index === steps.length - 1} onClick={() => setIndex(index + 1)}><ArrowRight size={17}/></button>
        </div>
      </div>
    </div>
    <Link className="journey-guides" to="/setup">{t('Инструкции для ПК', 'Desktop guides')}<ArrowUpRight size={16}/></Link>
    <dialog className="journey-guide" ref={guide} aria-labelledby="journey-chat-guide">
      <button type="button" onClick={() => guide.current?.close()} aria-label={t('Закрыть', 'Close')}><X size={20}/></button>
      <h3 id="journey-chat-guide">{t('Подключение AI Chat', 'Connect AI Chat')}</h3>
      <ol>
        <li>{t('Скопируйте ключ в разделе «Мои ключи».', 'Copy your key from My keys.')}</li>
        <li>{t('Откройте AI Chat и нажмите «Добавьте API-ключ Ksapi» над полем сообщения.', 'Open AI Chat and click “Add a Ksapi API key” above the message box.')}</li>
        <li>{t('Вставьте ключ, сохраните его и выберите модель.', 'Paste the key, save it and select a model.')}</li>
      </ol>
      <Link className="button" to={chatUrl}>{t('Открыть AI Chat', 'Open AI Chat')}<ArrowRight size={16}/></Link>
    </dialog>
  </section>;
}

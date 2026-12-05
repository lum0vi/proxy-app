import * as Select from '@radix-ui/react-select';
import { ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, ChevronUp, KeyRound, MessageSquare, PanelLeftClose, PanelLeftOpen, RefreshCw, Sparkle, Square, SquarePen, Trash2, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { chatKeyStorage, loadChatModels, streamChat, type ChatFamily, type ChatModel, type ChatTurn } from '../lib/model-chat';
import { usePreferences } from '../lib/preferences';
import type { CustomerKeySummary } from '../lib/store';
import { useRemote } from '../lib/useRemote';
import { CopyButton } from './CodeBlock';
import { ChatGptIcon, ClaudeIcon, GeminiIcon } from './ModelIcons';
import { PreferenceControls } from './PreferenceControls';
import '@fontsource-variable/google-sans';
import '@fontsource-variable/google-sans/wght-italic.css';
import '@fontsource-variable/source-serif-4';
import '@fontsource-variable/source-serif-4/wght-italic.css';
import './model-chat.css';

const ChatResponse = lazy(() => import('./ChatResponse'));

function FormattedResponse({ text, codeLabel }: { text: string; codeLabel: string }) {
  return <Suspense fallback={<div className="model-chat-text">{text}</div>}><ChatResponse text={text} codeLabel={codeLabel}/></Suspense>;
}

const families = {
  chatgpt: { name: 'ChatGPT', icon: ChatGptIcon },
  claude: { name: 'Claude', icon: ClaudeIcon },
  gemini: { name: 'Gemini', icon: GeminiIcon },
};
const familyIds = Object.keys(families) as ChatFamily[];

type ChatMessage = ChatTurn & { id: string; model?: string; status?: 'interrupted' | 'truncated' };
interface Conversation {
  id: string;
  family: ChatFamily;
  model: string;
  messages: ChatMessage[];
  updatedAt: number;
}

const historyPrefix = (userId: string) => `ksapi:model-chat:history:${userId}:`;

function readHistory(prefix: string): Conversation[] {
  const items: Conversation[] = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      try {
        const item = JSON.parse(localStorage.getItem(key) ?? 'null') as Conversation | null;
        if (item && familyIds.includes(item.family) && Array.isArray(item.messages)) items.push(item);
      } catch { /* Skip unreadable conversations. */ }
    }
  } catch { /* Keep the chat usable when browser storage is disabled. */ }
  return items.sort((a, b) => b.updatedAt - a.updatedAt);
}

function requestHistory(messages: ChatMessage[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const { role, content, status } of messages) {
    if (status === 'interrupted') continue;
    const last = turns.at(-1);
    if (last?.role === role) last.content += `\n\n${content}`;
    else turns.push({ role, content });
  }
  return turns;
}

function errorMessage(cause: unknown, ru: boolean) {
  const error = cause instanceof ApiError ? cause : null;
  switch (error?.status) {
    case 401: return ru ? 'Проверьте API-ключ Ksapi в настройках чата.' : 'Check your Ksapi API key in chat settings.';
    case 402: return ru ? 'Недостаточно средств на балансе ключа.' : 'The API key has insufficient balance.';
    case 403: return ru ? 'Доступ по этому ключу ограничен. Проверьте его статус.' : 'Access is restricted for this API key. Check its status.';
    case 429: return ru ? 'Достигнут лимит запросов. Попробуйте чуть позже.' : 'Request limit reached. Try again shortly.';
  }
  switch (error?.code) {
    case 'CHAT_OUTPUT_LIMIT': return ru ? 'Модель достигла лимита ответа.' : 'The model reached its response limit.';
    case 'CHAT_EMPTY_RESPONSE': return ru ? 'Модель вернула пустой ответ.' : 'The model returned an empty response.';
    case 'CHAT_STREAM_INTERRUPTED': return ru ? 'Ответ прервался. Попробуйте ещё раз.' : 'The response was interrupted. Try again.';
  }
  return ru ? 'Запрос не удался. Попробуйте ещё раз.' : 'The request failed. Try again.';
}

function ChatDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { locale } = usePreferences();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className="model-chat-dialog" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close(); }}>
    <div className="model-chat-dialog-head">
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="icon-button" aria-label={locale === 'ru' ? 'Закрыть' : 'Close'} onClick={close}><X size={19}/></button>
    </div>
    {children}
  </dialog>;
}

function ModelPicker({ label, family, models, value, disabled, select }: {
  label: string; family: ChatFamily; models: ChatModel[]; value?: string; disabled: boolean; select: (model: string) => void;
}) {
  return <Select.Root value={value ?? ''} disabled={disabled || !value} onValueChange={select}>
    <Select.Trigger className="model-chat-select" aria-label={label} title={value ?? label}>
      <Select.Value placeholder={label}/><Select.Icon asChild><ChevronDown size={14}/></Select.Icon>
    </Select.Trigger>
    <Select.Portal>
      <Select.Content className="model-chat-select-menu" data-family={family} position="popper" side="top" align="end" sideOffset={8} collisionPadding={12}>
        <Select.ScrollUpButton className="model-chat-select-scroll"><ChevronUp size={15}/></Select.ScrollUpButton>
        <Select.Viewport className="model-chat-select-options">
          <Select.Group>
            <Select.Label className="model-chat-select-label">{label}</Select.Label>
            {models.map(model => <Select.Item className="model-chat-select-option" value={model.id} key={model.id}>
              <Select.ItemText>{model.id}</Select.ItemText><Select.ItemIndicator><Check size={15}/></Select.ItemIndicator>
            </Select.Item>)}
          </Select.Group>
        </Select.Viewport>
        <Select.ScrollDownButton className="model-chat-select-scroll"><ChevronDown size={15}/></Select.ScrollDownButton>
      </Select.Content>
    </Select.Portal>
  </Select.Root>;
}

function ChatWorkspace({ userId, backTo }: { userId: string; backTo: string }) {
  const { locale, t } = usePreferences();
  const ru = locale === 'ru';
  const prefix = historyPrefix(userId);
  const [conversations, setConversations] = useState(() => readHistory(prefix));
  const [activeId, setActiveId] = useState(() => conversations[0]?.id ?? '');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [key, setKey] = useState(() => {
    try { return sessionStorage.getItem(chatKeyStorage(userId)) ?? ''; } catch { return ''; }
  });
  const [models, setModels] = useState<ChatModel[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(!!key);
  const [catalogError, setCatalogError] = useState<unknown>(null);
  const [settingsError, setSettingsError] = useState<unknown>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settings, setSettings] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [desktopHistoryOpen, setDesktopHistoryOpen] = useState(true);
  const historyId = useId();
  const [scrolled, setScrolled] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [answer, setAnswer] = useState<{ conversationId: string; text: string; model: string } | null>(null);
  const [failure, setFailure] = useState<{ conversationId: string; cause: unknown } | null>(null);
  const catalogRequest = useRef<AbortController | null>(null);
  const settingsRequest = useRef<AbortController | null>(null);
  const initialKey = useRef(key);
  const generation = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const scrollContainer = useRef<HTMLDivElement>(null);
  const messageList = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const { data: accountKeys } = useRemote(() => key
    ? api<{ keys: Pick<CustomerKeySummary, 'id' | 'label' | 'keyHint'>[] }>('/api/keys/summary')
    : Promise.resolve(null), [key]);

  const active = conversations.find(item => item.id === activeId);
  const hasMessages = !!active?.messages.length;
  const activeModels = models.filter(model => model.family === active?.family);
  const selected = activeModels.find(model => model.id === active?.model) ?? activeModels[0];
  const draft = drafts[activeId] ?? '';
  const currentAnswer = answer?.conversationId === activeId ? answer : null;
  const currentFailure = failure?.conversationId === activeId ? failure : null;
  const lastMessage = active?.messages.at(-1);
  const retryable = lastMessage?.role === 'user' || lastMessage?.status === 'interrupted';

  function refreshCatalog(value: string) {
    catalogRequest.current?.abort();
    const controller = new AbortController();
    catalogRequest.current = controller;
    setCatalogLoading(true);
    setCatalogError(null);
    void loadChatModels(value, controller.signal).then(items => {
      if (!controller.signal.aborted) setModels(items);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setCatalogError(cause);
    }).finally(() => {
      if (!controller.signal.aborted) setCatalogLoading(false);
    });
  }

  useEffect(() => {
    mounted.current = true;
    if (initialKey.current) refreshCatalog(initialKey.current);
    return () => {
      mounted.current = false;
      catalogRequest.current?.abort();
      settingsRequest.current?.abort();
      generation.current?.abort();
    };
  }, []);

  useEffect(() => {
    const element = scrollContainer.current;
    if (element && follow.current) element.scrollTop = element.scrollHeight;
  }, [activeId, active?.messages, currentAnswer, currentFailure]);

  useEffect(() => {
    const list = messageList.current;
    const scroller = scrollContainer.current;
    if (!list || !scroller) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [hasMessages]);

  function saveConversation(conversation: Conversation) {
    try { localStorage.setItem(prefix + conversation.id, JSON.stringify(conversation)); }
    catch { setStorageError(true); }
    setConversations(items => [conversation, ...items.filter(item => item.id !== conversation.id)]
      .sort((a, b) => b.updatedAt - a.updatedAt));
  }

  function openConversation(id: string) {
    follow.current = true;
    setActiveId(id);
    setMobileHistoryOpen(false);
  }

  function createConversation(family: ChatFamily) {
    const conversation = {
      id: crypto.randomUUID(), family, model: models.find(model => model.family === family)?.id ?? '',
      updatedAt: Date.now(), messages: [],
    };
    saveConversation(conversation);
    openConversation(conversation.id);
    setCreating(false);
  }

  function deleteConversation() {
    if (!active || answer?.conversationId === active.id) return;
    try { localStorage.removeItem(prefix + active.id); }
    catch { setStorageError(true); }
    const remaining = conversations.filter(item => item.id !== active.id);
    setConversations(remaining);
    setDrafts(items => {
      const remainingDrafts = { ...items };
      delete remainingDrafts[active.id];
      return remainingDrafts;
    });
    openConversation(remaining[0]?.id ?? '');
    setDeleting(false);
  }

  function openSettings() {
    setSettingsError(null);
    setSettings(true);
  }

  function closeSettings() {
    settingsRequest.current?.abort();
    setSettingsBusy(false);
    setSettings(false);
  }

  async function saveKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('apiKey') ?? '').trim();
    if (!value || settingsBusy || answer) return;
    const controller = new AbortController();
    settingsRequest.current = controller;
    setSettingsBusy(true);
    setSettingsError(null);
    try {
      const items = await loadChatModels(value, controller.signal);
      if (controller.signal.aborted) return;
      catalogRequest.current?.abort();
      try { sessionStorage.setItem(chatKeyStorage(userId), value); } catch { /* Use the key from memory. */ }
      setKey(value);
      setModels(items);
      setCatalogError(null);
      setCatalogLoading(false);
      setSettings(false);
    } catch (cause) {
      if (!controller.signal.aborted) setSettingsError(cause);
    } finally {
      if (!controller.signal.aborted) setSettingsBusy(false);
    }
  }

  function removeKey() {
    catalogRequest.current?.abort();
    try { sessionStorage.removeItem(chatKeyStorage(userId)); } catch { /* Browser storage is disabled. */ }
    setKey('');
    setModels([]);
    setCatalogError(null);
    setCatalogLoading(false);
    setSettings(false);
  }

  function setDraft(content: string) {
    setDrafts(items => ({ ...items, [activeId]: content }));
  }

  async function send(retry = false) {
    if (!active || !selected || !key || generation.current || (retry ? !retryable : !draft.trim())) return;
    const controller = new AbortController();
    generation.current = controller;
    const messages: ChatMessage[] = retry
      ? active.messages.filter(message => message.id !== lastMessage?.id || message.status !== 'interrupted')
      : [...active.messages, { role: 'user', content: draft.trim(), id: crypto.randomUUID() }];
    const conversation = { ...active, model: selected.id, messages, updatedAt: Date.now() };
    follow.current = true;
    setFailure(null);
    setAnswer({ conversationId: active.id, text: '', model: selected.id });
    if (!retry) setDraft('');
    saveConversation(conversation);
    let text = '';
    let status: ChatMessage['status'];
    try {
      const outcome = await streamChat(key, selected, requestHistory(messages), controller.signal, content => {
        text = content;
        setAnswer({ conversationId: active.id, text, model: selected.id });
      });
      if (outcome === 'truncated') status = 'truncated';
    } catch (cause) {
      status = 'interrupted';
      if (!controller.signal.aborted) setFailure({ conversationId: active.id, cause });
    } finally {
      if (mounted.current && text.trim()) saveConversation({
        ...conversation, updatedAt: Date.now(),
        messages: [...messages, { role: 'assistant', content: text, id: crypto.randomUUID(), model: selected.id, status }],
      });
      generation.current = null;
      setAnswer(null);
    }
  }

  const FamilyIcon = active ? families[active.family].icon : MessageSquare;
  const settingsTitle = ru ? 'API-ключ чата' : 'Chat API key';
  const pasteKeyTitle = ru ? 'Вставить ключ' : 'Paste key';
  const maskedKey = key.length > 4 ? `••••${key.slice(-4)}` : '••••';
  const keyHint = `${key.slice(0, 10)}…${key.slice(-4)}`;
  const matchingKeys = key ? accountKeys?.keys.filter(item => item.keyHint === keyHint) : undefined;
  const accountKey = matchingKeys?.length === 1 ? matchingKeys[0] : undefined;
  const keyLabel = key ? accountKey?.label || maskedKey : pasteKeyTitle;
  const topUpTitle = ru ? 'Пополнить баланс' : 'Top up balance';
  const topUpUrl = accountKey ? `/dashboard/usage?${new URLSearchParams({ key: accountKey.id })}` : '/dashboard/usage';
  const newTitle = ru ? 'Новый диалог' : 'New conversation';
  const historyTitle = ru ? 'История диалогов' : 'Conversation history';
  const showHistory = ru ? 'Показать историю диалогов' : 'Show conversation history';
  const hideHistory = ru ? 'Свернуть историю диалогов' : 'Hide conversation history';
  const deleteTitle = ru ? 'Удалить диалог' : 'Delete conversation';
  const backTitle = ru ? 'Выйти из чата' : 'Leave chat';
  const thinking = ru ? 'Думаю' : 'Thinking';
  const codeLabel = ru ? 'Код' : 'Code';

  return <main className="model-chat">
    <header className="model-chat-header">
      <Link className="icon-button model-chat-back" to={backTo} aria-label={backTitle} title={backTitle}><ArrowLeft size={21}/></Link>
      <h1>{t('modelChat')}</h1>
      <button type="button" className="icon-button model-chat-history-desktop" aria-controls={historyId} aria-expanded={desktopHistoryOpen}
        aria-label={desktopHistoryOpen ? hideHistory : showHistory} title={desktopHistoryOpen ? hideHistory : showHistory}
        onClick={() => setDesktopHistoryOpen(open => !open)}>{desktopHistoryOpen ? <PanelLeftClose size={19}/> : <PanelLeftOpen size={19}/>}</button>
      <button type="button" className="icon-button model-chat-history-mobile" aria-controls={historyId} aria-expanded={mobileHistoryOpen}
        aria-label={mobileHistoryOpen ? hideHistory : showHistory} title={mobileHistoryOpen ? hideHistory : showHistory}
        onClick={() => setMobileHistoryOpen(open => !open)}>{mobileHistoryOpen ? <PanelLeftClose size={19}/> : <PanelLeftOpen size={19}/>}</button>
      {!desktopHistoryOpen && <button type="button" className="icon-button model-chat-quick-new" aria-label={newTitle} title={newTitle}
        onClick={() => setCreating(true)}><SquarePen size={18}/></button>}
      <div className="model-chat-header-actions">
        <Link className="model-chat-top-up" to={topUpUrl} aria-label={topUpTitle} title={topUpTitle}>
          <Sparkle size={18} fill="currentColor" aria-hidden="true"/><span>{topUpTitle}</span>
        </Link>
        <button type="button" className="model-chat-key" aria-label={key ? `${settingsTitle}: ${keyLabel}` : pasteKeyTitle}
          title={key ? `${settingsTitle}: ${keyLabel}` : pasteKeyTitle} data-connected={!!key} onClick={openSettings}>
          <KeyRound size={17} aria-hidden="true"/><span>{keyLabel}</span>
        </button>
        <PreferenceControls/>
      </div>
    </header>

    <div className="model-chat-layout" data-history-open={desktopHistoryOpen}>
      {mobileHistoryOpen && <button type="button" className="model-chat-history-backdrop" aria-label={hideHistory} tabIndex={-1} onClick={() => setMobileHistoryOpen(false)}/>}
      <aside id={historyId} className="model-chat-history" data-mobile-open={mobileHistoryOpen} aria-label={historyTitle}>
        <button type="button" className="model-chat-new" onClick={() => setCreating(true)}><SquarePen size={17}/>{newTitle}</button>
        <h2>{historyTitle}</h2>
        <ul>{conversations.map(item => {
          const { name, icon: Icon } = families[item.family];
          const label = item.messages[0]?.content ?? name;
          const isActive = item.id === activeId;
          return <li key={item.id} data-active={isActive || undefined}>
            <button type="button" className="model-chat-history-item" data-family={item.family} aria-current={isActive ? 'true' : undefined} title={label} onClick={() => openConversation(item.id)}>
              <Icon size={19}/><span>{label}</span>
            </button>
            {isActive && <button type="button" className="icon-button model-chat-delete" aria-label={deleteTitle} title={deleteTitle} disabled={!!currentAnswer} onClick={() => setDeleting(true)}><Trash2 size={15}/></button>}
          </li>;
        })}</ul>
      </aside>

      <div className="model-chat-pane" data-family={active?.family} data-scrolled={hasMessages && scrolled}>
        <div className="model-chat-scroll" ref={scrollContainer} onScroll={event => {
          const element = event.currentTarget;
          follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
          setScrolled(element.scrollTop > 2);
        }}>
          {!hasMessages ? <div className="model-chat-welcome">
            <h2>{ru ? 'Чем могу помочь?' : 'How can I help?'}</h2>
            {!active && <button type="button" className="button" onClick={() => setCreating(true)}>{newTitle}<ArrowRight size={16}/></button>}
          </div> : active && <div className="model-chat-messages" ref={messageList}>
            {active.messages.map(message => <article key={message.id} className={`model-chat-message ${message.role}`}>
              {message.role === 'assistant' && <div className="model-chat-message-meta"><FamilyIcon size={17}/><span>{message.model ?? families[active.family].name}</span></div>}
              {message.role === 'assistant' ? <FormattedResponse text={message.content} codeLabel={codeLabel}/>
                : <div className="model-chat-text">{message.content}</div>}
              {message.status && <small className="model-chat-note">{message.status === 'truncated'
                ? (ru ? 'Достигнут лимит ответа' : 'Response limit reached') : (ru ? 'Ответ прерван' : 'Response interrupted')}</small>}
              {message.role === 'assistant' && <CopyButton value={message.content} iconOnly/>}
            </article>)}
            {currentAnswer && <article className="model-chat-message assistant">
              <div className="model-chat-message-meta"><FamilyIcon size={17}/><span>{currentAnswer.model}</span></div>
              {currentAnswer.text.trim() ? <FormattedResponse text={currentAnswer.text} codeLabel={codeLabel}/>
                : <p className="model-chat-thinking" role="status" aria-label={`${thinking}...`}>{thinking}<span aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></p>}
            </article>}
            {currentFailure && <p className="model-chat-error" role="alert">{errorMessage(currentFailure.cause, ru)}</p>}
            {retryable && !currentAnswer && <button type="button" className="button small ghost model-chat-retry" disabled={!selected || !!answer} onClick={() => void send(true)}><RefreshCw size={15}/>{t('retry')}</button>}
          </div>}
        </div>

        {active && <div className="model-chat-composer-area">
          {!key ? <p className="model-chat-notice"><button type="button" className="text-button" onClick={openSettings}>{ru ? 'Добавьте API-ключ Ksapi' : 'Add a Ksapi API key'}</button>{ru ? ', чтобы отправить сообщение.' : ' to send a message.'}</p>
            : catalogLoading ? <p className="model-chat-notice" role="status">{t('loading')}</p>
            : catalogError ? <p className="model-chat-notice" role="alert">{errorMessage(catalogError, ru)} <button className="text-button" type="button" onClick={() => refreshCatalog(key)}>{t('retry')}</button></p>
            : !selected && <p className="model-chat-notice" role="status">{ru ? 'Для этого семейства нет моделей, доступных по ключу.' : 'This key has no available models in this family.'}</p>}
          <form className="model-chat-composer" onSubmit={event => { event.preventDefault(); void send(); }}>
            <textarea aria-label={ru ? 'Сообщение' : 'Message'} placeholder={ru ? 'Напишите сообщение…' : 'Write a message…'} rows={2} value={draft} onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send();
                }
              }}/>
            <div className="model-chat-composer-actions">
              {answer && !currentAnswer && <p className="model-chat-note" role="status">{ru ? 'Модель отвечает в другом диалоге.' : 'The model is responding in another conversation.'}</p>}
              <ModelPicker label={t('model')} family={active.family} models={activeModels} value={selected?.id} disabled={!!currentAnswer}
                select={model => saveConversation({ ...active, model })}/>
              {currentAnswer ? <button type="button" className="model-chat-send" aria-label={ru ? 'Остановить ответ' : 'Stop response'} onClick={() => generation.current?.abort()}><Square size={16} fill="currentColor"/></button>
                : <button type="submit" className="model-chat-send" aria-label={ru ? 'Отправить' : 'Send'} disabled={!selected || !draft.trim() || !!answer}><ArrowUp size={21}/></button>}
            </div>
          </form>
        </div>}
      </div>
    </div>
    {storageError && <p className="model-chat-error" role="alert">{ru ? 'Не удалось обновить историю в браузере.' : 'Could not update the history stored in this browser.'}</p>}

    {creating && <ChatDialog title={newTitle} close={() => setCreating(false)}>
      <p className="model-chat-note">{ru ? 'Выберите семейство моделей.' : 'Choose a model family.'}</p>
      <div className="model-chat-family-options">{familyIds.map(family => {
        const { name, icon: Icon } = families[family];
        return <button key={family} type="button" data-family={family} onClick={() => createConversation(family)}>
          <span className="model-chat-family-icon"><Icon size={21}/></span><strong>{name}</strong><ArrowRight size={17}/>
        </button>;
      })}</div>
    </ChatDialog>}

    {settings && <ChatDialog title={settingsTitle} close={closeSettings}>
      <form className="model-chat-settings" onSubmit={event => void saveKey(event)}>
        <p className="model-chat-note">{ru ? 'Вставьте ключ из раздела' : 'Paste your key from'} <Link to="/dashboard/keys">{t('keys')}</Link>. {ru ? 'Ключ хранится до закрытия вкладки.' : 'The key is saved for this tab session.'}</p>
        {key && <p className="model-chat-note">{ru ? 'Текущий ключ' : 'Current key'} <code>{maskedKey}</code></p>}
        <label className="field"><span>{key ? (ru ? 'Новый API-ключ' : 'New API key') : t('apiKey')}</span>
          <input type="password" name="apiKey" placeholder="pk_live_…" autoComplete="off" data-initial-focus maxLength={300} required disabled={settingsBusy || !!answer}/>
        </label>
        {settingsError != null && <p className="model-chat-error" role="alert">{errorMessage(settingsError, ru)}</p>}
        {answer && <p className="model-chat-note">{ru ? 'Дождитесь завершения ответа, чтобы изменить ключ.' : 'Wait for the response to finish before changing the key.'}</p>}
        <div className="model-chat-dialog-actions">
          {key && <button type="button" className="button ghost" disabled={settingsBusy || !!answer} onClick={removeKey}>{ru ? 'Убрать ключ' : 'Remove key'}</button>}
          <button type="submit" className="button" disabled={settingsBusy || !!answer}>{settingsBusy ? t('loading') : t('save')}</button>
        </div>
      </form>
    </ChatDialog>}

    {deleting && <ChatDialog title={deleteTitle} close={() => setDeleting(false)}>
      <p className="model-chat-note">{ru ? 'Сообщения этого диалога будут удалены из истории браузера.' : 'This conversation’s messages will be removed from browser history.'}</p>
      <div className="model-chat-dialog-actions">
        <button type="button" className="button ghost" onClick={() => setDeleting(false)}>{ru ? 'Отмена' : 'Cancel'}</button>
        <button type="button" className="button danger" onClick={deleteConversation}>{ru ? 'Удалить' : 'Delete'}</button>
      </div>
    </ChatDialog>}
  </main>;
}

export default function ModelChat() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const from = params.get('from');
  const backTo = from === '/' || from === '/docs' || from === '/setup' ? from : '/dashboard';
  return user && <ChatWorkspace key={user.id} userId={user.id} backTo={backTo}/>;
}

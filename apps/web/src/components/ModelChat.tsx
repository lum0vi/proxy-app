import * as Select from '@radix-ui/react-select';
import { ArrowLeft, ArrowRight, ArrowUp, AudioLines, Boxes, Check, ChevronDown, FileText, KeyRound, Link2, MessageSquare, MoonStar, Orbit, PanelLeftClose, PanelLeftOpen, Paperclip, RefreshCw, Sparkle, Square, SquarePen, Trash2, Waves, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useEffectEvent, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { errorMessage } from '../lib/chat-errors';
import { createChatReveal } from '../lib/chat-reveal';
import { useAuth } from '../lib/auth';
import { deleteChatFiles, readChatFiles, saveChatFiles } from '../lib/chat-file-storage';
import { chatFileAccept, chatTransferFiles, prepareChatFiles, validateChatFile, type ChatFile } from '../lib/chat-files';
import { chatLinksPerMessage, chatPagePreview, findChatLinks, linkIssueText, loadChatLinks, type ChatLinkIssue } from '../lib/chat-links';
import { chatErrorRequestId, chatKeyStorage, loadChatModels, prepareChatRequest, streamChat, type ChatFamily, type ChatModel, type ChatTurn } from '../lib/model-chat';
import { usePreferences } from '../lib/preferences';
import type { CustomerKeySummary } from '../lib/store';
import { useRemote } from '../lib/useRemote';
import { ChatIcon } from './ChatIcon';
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
  grok: { name: 'Grok', icon: Orbit },
  deepseek: { name: 'DeepSeek', icon: Waves },
  kimi: { name: 'Kimi', icon: MoonStar },
  glm: { name: 'GLM', icon: Boxes },
  minimax: { name: 'MiniMax', icon: AudioLines },
};
const familyIds = Object.keys(families) as ChatFamily[];

type Attachment = { id: string; name: string; detached?: boolean; webSource?: boolean };
type ChatMessage = Omit<ChatTurn, 'files'> & {
  id: string;
  model?: string;
  status?: 'interrupted' | 'truncated';
  attachments?: Attachment[];
  linkIssues?: ChatLinkIssue[];
  linksLimited?: boolean;
};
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

function requestHistory(messages: ChatMessage[], fileIndex: Map<string, ChatFile>, filePrompt: string): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const { role, content, status, attachments, linkIssues, linksLimited } of messages) {
    if (status === 'interrupted') continue;
    const files = attachments?.filter(file => !file.detached).map(({ id, name }) => {
      const file = fileIndex.get(id);
      if (!file) throw new ApiError(400, 'CHAT_FILE_MISSING', name);
      return file;
    }) ?? [];
    if ((!content && !files.length) || (!turns.length && role === 'assistant')) continue;
    const unavailable = linkIssues?.filter(issue => issue.status !== 'metadata' && issue.status !== 'excerpt').map(issue => issue.url);
    const prompt = [content,
      unavailable?.length && 'The chat could not open the URLs listed below. Do not claim to have read them.\n' + JSON.stringify(unavailable),
      linksLimited && 'The chat only opened the first three URLs in this message. Only claim to have read sources with retrieved content.',
    ].filter(Boolean).join('\n\n');
    const last = turns.at(-1);
    if (last?.role === role) {
      last.content = [last.content, prompt].filter(Boolean).join('\n\n');
      if (files.length) last.files = [...(last.files ?? []), ...files];
    } else turns.push({ role, content: prompt, files });
  }
  return turns.map(turn => turn.files?.length && !turn.content ? { ...turn, content: filePrompt } : turn);
}

function AttachmentChip({ name, detached, remove, removeLabel, disabled, webSource, preview }: {
  name: string; detached?: boolean; remove?: () => void; removeLabel?: string; disabled?: boolean; webSource?: boolean;
  preview?: () => Promise<string>;
}) {
  const ru = usePreferences().locale === 'ru';
  const [excerpt, setExcerpt] = useState<string>();
  const Icon = webSource ? Link2 : FileText;
  return <li className="model-chat-file" data-detached={detached || undefined} title={name}>
    <Icon size={15} aria-hidden="true"/>
    {preview && !detached ? <details className="model-chat-source" onToggle={event => {
      if (event.currentTarget.open && excerpt === undefined) {
        void preview().then(setExcerpt, () => setExcerpt(ru ? 'Сохранённый текст недоступен.' : 'Saved text is unavailable.'));
      }
    }}>
      <summary>{ru ? 'Источник' : 'Source'} · {new URL(name).host}</summary>
      <div tabIndex={0}>{excerpt ?? (ru ? 'Загрузка…' : 'Loading…')}</div>
    </details> : <span>{name}</span>}
    {remove && <button type="button" className="icon-button" aria-label={removeLabel} title={removeLabel} disabled={disabled} onClick={remove}>
      <X size={14} aria-hidden="true"/>
    </button>}
  </li>;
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
      <Select.Content className="model-chat-select-menu" aria-label={label} data-family={family} position="popper" side="top" align="end" sideOffset={8} collisionPadding={12}>
        <div className="model-chat-select-label" aria-hidden="true">{label}</div>
        <Select.Viewport className="model-chat-select-options">
          {models.map(model => <Select.Item className="model-chat-select-option" value={model.id} key={model.id}>
            <Select.ItemText>{model.id}</Select.ItemText><Select.ItemIndicator><Check size={15}/></Select.ItemIndicator>
          </Select.Item>)}
        </Select.Viewport>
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
  const [fileDrafts, setFileDrafts] = useState<Record<string, File[]>>({});
  const [fileFailure, setFileFailure] = useState<{ conversationId: string; cause: unknown } | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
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
  const [answer, setAnswer] = useState<{ conversationId: string; text: string; model: string; preparing?: 'files' | 'links' } | null>(null);
  const [failure, setFailure] = useState<{ conversationId: string; cause: unknown } | null>(null);
  const catalogRequest = useRef<AbortController | null>(null);
  const settingsRequest = useRef<AbortController | null>(null);
  const initialKey = useRef(key);
  const generation = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const dragDepth = useRef(0);
  const temporaryFiles = useRef(new Map<string, ChatFile>());
  const mounted = useRef(false);
  const scrollContainer = useRef<HTMLDivElement>(null);
  const messageList = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const lastScroll = useRef(0);
  const { data: accountKeys } = useRemote(() => key
    ? api<{ keys: Pick<CustomerKeySummary, 'id' | 'label' | 'keyHint'>[] }>('/api/keys/summary')
    : Promise.resolve(null), [key]);

  const active = conversations.find(item => item.id === activeId);
  const hasMessages = !!active?.messages.length;
  const availableFamilies = key && models.length
    ? familyIds.filter(family => models.some(model => model.family === family)) : familyIds;
  const activeModels = models.filter(model => model.family === active?.family);
  const selected = activeModels.find(model => model.id === active?.model) ?? activeModels[0];
  const draft = drafts[activeId] ?? '';
  const draftFiles = fileDrafts[activeId] ?? [];
  const currentFileFailure = fileFailure?.conversationId === activeId ? fileFailure : null;
  const currentAnswer = answer?.conversationId === activeId ? answer : null;
  const currentFailure = failure?.conversationId === activeId ? failure : null;
  const requestId = chatErrorRequestId(currentFailure?.cause);
  const canAttach = !!(active && selected && key && !currentAnswer && !settings && !creating && !deleting);
  const lastMessage = active?.messages.at(-1);
  const lastUser = lastMessage?.role === 'user' ? lastMessage : active?.messages.at(-2);
  const retryable = (lastMessage?.role === 'user' || lastMessage?.status === 'interrupted')
    && !!(lastUser?.content || lastUser?.attachments?.some(file => !file.detached));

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
  }, [activeId, hasMessages]);

  useEffect(() => {
    const list = messageList.current;
    const scroller = scrollContainer.current;
    if (!list || !scroller) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    function advance() {
      frame = 0;
      if (!follow.current || !scroller) return;
      const gap = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
      if (gap <= 0) return;
      scroller.scrollTop += reduced.matches || gap < 2 ? gap : Math.ceil(gap * 0.3);
      if (scroller.scrollTop < scroller.scrollHeight - scroller.clientHeight - 1) frame = requestAnimationFrame(advance);
    }
    const observer = new ResizeObserver(() => {
      if (!frame && follow.current) frame = requestAnimationFrame(advance);
    });
    observer.observe(list);
    observer.observe(scroller);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [activeId, hasMessages]);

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
    removeStoredFiles(active.id, active.messages.flatMap(message => message.attachments?.map(file => file.id) ?? []));
    const remaining = conversations.filter(item => item.id !== active.id);
    setConversations(remaining);
    setDrafts(items => {
      const remainingDrafts = { ...items };
      delete remainingDrafts[active.id];
      return remainingDrafts;
    });
    setFileDrafts(items => {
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

  function addDraftFiles(files: Iterable<File>) {
    const accepted: File[] = [];
    let cause: unknown = null;
    for (const file of files) {
      try {
        validateChatFile(file);
        accepted.push(file);
      } catch (error) { cause ??= error; }
    }
    setFileFailure(cause ? { conversationId: activeId, cause } : null);
    if (accepted.length) setFileDrafts(items => ({ ...items, [activeId]: [...(items[activeId] ?? []), ...accepted] }));
  }

  // After clicking empty space the browser dispatches paste on the document body.
  const pasteFiles = useEffectEvent((event: ClipboardEvent) => {
    if (!canAttach || event.defaultPrevented || !event.clipboardData) return;
    const files = chatTransferFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    addDraftFiles(files);
    composerInput.current?.focus();
  });

  useEffect(() => {
    document.addEventListener('paste', pasteFiles);
    return () => document.removeEventListener('paste', pasteFiles);
  }, []);

  function removeStoredFiles(conversationId: string, ids: string[]) {
    if (!ids.length) return;
    for (const id of ids) temporaryFiles.current.delete(id);
    void deleteChatFiles(prefix + conversationId, ids).catch(() => setStorageError(true));
  }

  function detachFile(messageId: string, fileId: string) {
    if (!active || currentAnswer) return;
    const messages = active.messages.map(message => message.id === messageId ? {
      ...message,
      attachments: message.attachments?.map(file => file.id === fileId ? { ...file, detached: true } : file),
    } : message);
    saveConversation({ ...active, messages });
    removeStoredFiles(active.id, [fileId]);
    setFileFailure(null);
    setFailure(null);
  }

  async function send(retry = false) {
    if (!active || !selected || !key || generation.current || (retry ? !retryable : !draft.trim() && !draftFiles.length)) return;
    const userMessage: ChatMessage | undefined = retry ? lastUser : { role: 'user', content: draft.trim(), id: crypto.randomUUID() };
    if (!userMessage) return;
    const controller = new AbortController();
    generation.current = controller;
    const signal = controller.signal;
    follow.current = true;
    setFailure(null);
    setFileFailure(null);
    const attachments = active.messages.flatMap(message => message.attachments?.filter(file => !file.detached) ?? []);
    const waiting = { conversationId: active.id, text: '', model: selected.id };
    setAnswer({ ...waiting, preparing: attachments.length || (!retry && draftFiles.length) ? 'files' : undefined });
    let submitted: Conversation | undefined;
    let text = '';
    let status: ChatMessage['status'];
    try {
      const fileIndex = new Map(temporaryFiles.current);
      const ids = attachments.map(file => file.id).filter(id => !fileIndex.has(id));
      if (ids.length) {
        const stored = await readChatFiles(prefix + active.id, ids).catch(() => []);
        for (const file of stored) fileIndex.set(file.id, file);
      }
      signal.throwIfAborted();
      const newFiles = retry ? [] : await prepareChatFiles(draftFiles, signal);
      const previousLinks = new Set(userMessage.attachments?.filter(file => file.webSource).map(file => file.name));
      const { urls: links, limited } = findChatLinks(userMessage.content);
      const urls = links.filter(url => !previousLinks.has(url));
      let linkIssues = userMessage.linkIssues;
      if (urls.length) {
        setAnswer({ ...waiting, preparing: 'links' });
        const pages = await loadChatLinks(urls, signal);
        newFiles.push(...pages.files);
        linkIssues = [...(linkIssues ?? []).filter(issue => !urls.includes(issue.url)), ...pages.issues];
      }
      for (const file of newFiles) fileIndex.set(file.id, file);
      const messageAttachments = [...(userMessage.attachments ?? []), ...newFiles.map(({ id, name, webSource }) => ({ id, name, webSource }))];
      const message: ChatMessage = { ...userMessage, linkIssues, linksLimited: limited || undefined,
        attachments: messageAttachments.length ? messageAttachments : undefined };
      const messages: ChatMessage[] = retry
        ? active.messages.filter(message => message.id !== lastMessage?.id || message.status !== 'interrupted')
          .map(item => item.id === message.id ? message : item)
        : [...active.messages, message];
      const filePrompt = ru ? 'Кратко опиши содержимое приложенных файлов.' : 'Briefly describe the attached files.';
      const request = prepareChatRequest(selected, requestHistory(messages, fileIndex, filePrompt));
      signal.throwIfAborted();
      if (newFiles.length) {
        try { await saveChatFiles(prefix + active.id, newFiles); }
        catch {
          for (const file of newFiles) temporaryFiles.current.set(file.id, file);
          setStorageError(true);
        }
      }
      submitted = { ...active, model: selected.id, messages, updatedAt: Date.now() };
      if (!retry) {
        setDraft('');
        setFileDrafts(items => ({ ...items, [active.id]: [] }));
      }
      saveConversation(submitted);
      setAnswer({ ...waiting });
      const reveal = createChatReveal(signal, visible => setAnswer({ ...waiting, text: visible }));
      try {
        const outcome = await streamChat(key, request, signal, content => {
          text = content;
          reveal.push(content);
        }, model => {
          waiting.model = model;
          setAnswer({ ...waiting });
        });
        if (outcome === 'truncated') status = 'truncated';
        await reveal.finish();
      } finally { reveal.dispose(); }
    } catch (cause) {
      status = 'interrupted';
      if (!signal.aborted) (submitted ? setFailure : setFileFailure)({ conversationId: active.id, cause });
    } finally {
      if (mounted.current && submitted && text.trim()) saveConversation({
        ...submitted, updatedAt: Date.now(),
        messages: [...submitted.messages, { role: 'assistant', content: text, id: crypto.randomUUID(), model: waiting.model, status }],
      });
      generation.current = null;
      setAnswer(null);
    }
  }

  const FamilyIcon = active ? families[active.family].icon : MessageSquare;
  const attachLabel = ru ? 'Прикрепить файлы' : 'Attach files';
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

  return <main className="model-chat" onDragEnter={event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepth.current++;
    setDraggingFiles(true);
  }} onDragOver={event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = canAttach ? 'copy' : 'none';
  }} onDragLeave={() => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setDraggingFiles(false);
  }} onDrop={event => {
    const files = chatTransferFiles(event.dataTransfer);
    if (!files.length && !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDraggingFiles(false);
    if (canAttach && files.length) {
      addDraftFiles(files);
      composerInput.current?.focus();
    }
  }}>
    {canAttach && draggingFiles && <div className="model-chat-drop-target" aria-hidden="true">
      <span><Paperclip size={22}/>{ru ? 'Отпустите, чтобы прикрепить файлы' : 'Drop to attach files'}</span>
    </div>}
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
          const label = item.messages[0]?.content || item.messages[0]?.attachments?.[0]?.name || name;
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
          // A growing response can temporarily be far below our animated scroll position.
          const gap = element.scrollHeight - element.scrollTop - element.clientHeight;
          if (gap < 4) follow.current = true;
          else if (element.scrollTop < lastScroll.current) follow.current = false;
          else if (gap < 48) follow.current = true;
          lastScroll.current = element.scrollTop;
          setScrolled(element.scrollTop > 2);
        }}>
          {!hasMessages ? <div className="model-chat-welcome">
            <span className="model-chat-family-icon" aria-hidden="true">{active ? <FamilyIcon size={28}/> : <ChatIcon size={28}/>}</span>
            <h2>{ru ? 'Чем могу помочь?' : 'How can I help?'}</h2>
            {!active && <button type="button" className="button" onClick={() => setCreating(true)}>{newTitle}<ArrowRight size={16}/></button>}
          </div> : active && <div className="model-chat-messages" ref={messageList}>
            {active.messages.map(message => <article key={message.id} className={`model-chat-message ${message.role}`}>
              {message.role === 'assistant' && <div className="model-chat-message-meta"><FamilyIcon size={17}/><span>{message.model ?? families[active.family].name}</span></div>}
              {!!message.attachments?.length && <ul className="model-chat-files" onClickCapture={event => {
                if (event.target instanceof Element && event.target.closest('.model-chat-source summary')) follow.current = false;
              }}>
                {message.attachments.map(file => <AttachmentChip key={file.id} name={file.name} detached={file.detached} webSource={file.webSource}
                  preview={file.webSource ? async () => {
                    const source = temporaryFiles.current.get(file.id) ?? (await readChatFiles(prefix + active.id, [file.id]))[0];
                    if (!source) throw new Error('Missing source');
                    return chatPagePreview(source);
                  } : undefined}
                  remove={file.detached ? undefined : () => detachFile(message.id, file.id)} disabled={!!currentAnswer}
                  removeLabel={ru ? `Убрать «${file.name}» из контекста` : `Remove “${file.name}” from context`}/>)}
              </ul>}
              {message.role === 'assistant' ? <FormattedResponse text={message.content} codeLabel={codeLabel}/>
                : message.content && <div className="model-chat-text">{message.content}</div>}
              {(!!message.linkIssues?.length || message.linksLimited) && <ul className="model-chat-link-issues">
                {message.linkIssues?.map(issue => <li className="model-chat-note" key={issue.url} title={issue.url}>
                  {new URL(issue.url).host} · {linkIssueText(issue.status, ru)}{issue.httpStatus ? ` (HTTP ${issue.httpStatus})` : ''}
                </li>)}
                {message.linksLimited && <li className="model-chat-note">{ru
                  ? `Чат открывает до ${chatLinksPerMessage} ссылок в одном сообщении.` : `Chat opens up to ${chatLinksPerMessage} links per message.`}</li>}
              </ul>}
              {message.status && <small className="model-chat-note">{message.status === 'truncated'
                ? (ru ? 'Достигнут лимит ответа' : 'Response limit reached') : (ru ? 'Ответ прерван' : 'Response interrupted')}</small>}
              {message.role === 'assistant' && <CopyButton value={message.content} iconOnly/>}
            </article>)}
            {currentAnswer && <article className="model-chat-message assistant">
              <div className="model-chat-message-meta"><FamilyIcon size={17}/><span>{currentAnswer.model}</span></div>
              {currentAnswer.text.trim() ? <FormattedResponse text={currentAnswer.text} codeLabel={codeLabel}/>
                : <p className="model-chat-thinking" role="status" aria-label={`${thinking}...`}>{thinking}<span aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></p>}
            </article>}
            {currentFailure && <div role="alert">
              <p className="model-chat-error">{errorMessage(currentFailure.cause, ru)}</p>
              {requestId && <small className="model-chat-note">{ru ? 'Номер запроса' : 'Request ID'} <code>{requestId}</code></small>}
            </div>}
            {retryable && !currentAnswer && <button type="button" className="button small ghost model-chat-retry" disabled={!selected || !!answer} onClick={() => void send(true)}><RefreshCw size={15}/>{t('retry')}</button>}
          </div>}
        </div>

        {active && <div className="model-chat-composer-area">
          {!key ? <p className="model-chat-notice"><button type="button" className="text-button" onClick={openSettings}>{ru ? 'Добавьте API-ключ Ksapi' : 'Add a Ksapi API key'}</button>{ru ? ', чтобы отправить сообщение.' : ' to send a message.'}</p>
            : catalogLoading ? <p className="model-chat-notice" role="status">{t('loading')}</p>
            : catalogError ? <p className="model-chat-notice" role="alert">{errorMessage(catalogError, ru)} <button className="text-button" type="button" onClick={() => refreshCatalog(key)}>{t('retry')}</button></p>
            : !selected && <p className="model-chat-notice" role="status">{ru ? 'Для этого семейства нет моделей, доступных по ключу.' : 'This key has no available models in this family.'}</p>}
          <form className="model-chat-composer" onSubmit={event => { event.preventDefault(); void send(); }}>
            {!!draftFiles.length && <ul className="model-chat-files model-chat-draft-files">
              {draftFiles.map((file, index) => <AttachmentChip key={`${index}:${file.name}`} name={file.name} disabled={!!currentAnswer}
                removeLabel={ru ? `Убрать «${file.name}»` : `Remove “${file.name}”`}
                remove={() => {
                  setFileDrafts(items => ({ ...items, [activeId]: items[activeId]?.filter((_, position) => position !== index) ?? [] }));
                  setFileFailure(null);
                }}/>)}
            </ul>}
            <textarea ref={composerInput} aria-label={ru ? 'Сообщение' : 'Message'} placeholder={ru ? 'Напишите сообщение…' : 'Write a message…'} rows={2} value={draft}
              readOnly={!!currentAnswer?.preparing} onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send();
                }
              }}/>
            <div className="model-chat-composer-actions">
              <input ref={fileInput} type="file" accept={chatFileAccept} multiple hidden onChange={event => {
                addDraftFiles(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
              }}/>
              <button type="button" className="icon-button model-chat-attach" aria-label={attachLabel}
                title={ru ? 'Выберите файлы, вставьте через Ctrl+V или перетащите в чат' : 'Choose files, paste with Ctrl+V or drag them into chat'}
                disabled={!canAttach} onClick={() => fileInput.current?.click()}><Paperclip size={19} aria-hidden="true"/></button>
              {currentAnswer?.preparing && <p className="model-chat-note" role="status">{currentAnswer.preparing === 'links'
                ? (ru ? 'Открываем ссылки…' : 'Opening links…') : (ru ? 'Подготовка файлов…' : 'Preparing files…')}</p>}
              {answer && !currentAnswer && <p className="model-chat-note" role="status">{ru ? 'Модель отвечает в другом диалоге.' : 'The model is responding in another conversation.'}</p>}
              <ModelPicker label={t('model')} family={active.family} models={activeModels} value={selected?.id} disabled={!!currentAnswer}
                select={model => saveConversation({ ...active, model })}/>
              {currentAnswer ? <button type="button" className="model-chat-send" aria-label={ru ? 'Остановить ответ' : 'Stop response'} onClick={() => generation.current?.abort()}><Square size={16} fill="currentColor"/></button>
                : <button type="submit" className="model-chat-send" aria-label={ru ? 'Отправить' : 'Send'} disabled={!selected || (!draft.trim() && !draftFiles.length) || !!answer}><ArrowUp size={21}/></button>}
            </div>
          </form>
          {currentFileFailure && <p className="model-chat-error model-chat-files-error" role="alert">{errorMessage(currentFileFailure.cause, ru)}</p>}
        </div>}
      </div>
    </div>
    {storageError && <p className="model-chat-error" role="alert">{ru ? 'Не удалось обновить историю в браузере.' : 'Could not update the history stored in this browser.'}</p>}

    {creating && <ChatDialog title={newTitle} close={() => setCreating(false)}>
      <p className="model-chat-note">{ru ? 'Выберите семейство моделей.' : 'Choose a model family.'}</p>
      <div className="model-chat-family-options">{availableFamilies.map(family => {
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

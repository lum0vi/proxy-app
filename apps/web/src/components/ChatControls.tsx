import * as Select from '@radix-ui/react-select';
import { ArrowRight, ArrowUp, AudioLines, Boxes, Check, ChevronDown, KeyRound, MoonStar, Orbit, Waves } from 'lucide-react';
import type { ChatFamily } from '../lib/model-chat';
import { usePreferences } from '../lib/preferences';
import { ChatIcon } from './ChatIcon';
import { ChatGptIcon, ClaudeIcon, GeminiIcon } from './ModelIcons';
import '@fontsource-variable/google-sans';
import '@fontsource-variable/google-sans/wght-italic.css';
import '@fontsource-variable/source-serif-4';
import '@fontsource-variable/source-serif-4/wght-italic.css';
import './model-chat.css';

export const families = {
  chatgpt: { name: 'ChatGPT', icon: ChatGptIcon },
  claude: { name: 'Claude', icon: ClaudeIcon },
  gemini: { name: 'Gemini', icon: GeminiIcon },
  grok: { name: 'Grok', icon: Orbit },
  deepseek: { name: 'DeepSeek', icon: Waves },
  kimi: { name: 'Kimi', icon: MoonStar },
  glm: { name: 'GLM', icon: Boxes },
  minimax: { name: 'MiniMax', icon: AudioLines },
};

export function ChatKeyButton({ label, connected, onClick, title = label }: {
  label: string; connected: boolean; onClick: () => void; title?: string;
}) {
  return <button type="button" className="model-chat-key" data-tour-target="chatKey"
    aria-label={title} title={title} data-connected={connected} onClick={onClick}>
    <KeyRound size={17} aria-hidden="true"/><span>{label}</span>
  </button>;
}

export function ChatWelcome({ family, newTitle, create }: {
  family?: ChatFamily; newTitle: string; create: () => void;
}) {
  const { locale } = usePreferences();
  const Icon = family ? families[family].icon : ChatIcon;
  return <div className="model-chat-welcome">
    <span className="model-chat-family-icon" aria-hidden="true"><Icon size={28}/></span>
    <h2>{locale === 'ru' ? 'Чем могу помочь?' : 'How can I help?'}</h2>
    {!family && <button type="button" className="button" data-tour-target="chatNew" onClick={create}>
      {newTitle}<ArrowRight size={16}/>
    </button>}
  </div>;
}

export function ChatFamilyOptions({ options, choose }: { options: ChatFamily[]; choose: (family: ChatFamily) => void }) {
  return <div className="model-chat-family-options">{options.map(family => {
    const { name, icon: Icon } = families[family];
    return <button key={family} type="button" data-family={family} onClick={() => choose(family)}>
      <span className="model-chat-family-icon"><Icon size={21}/></span><strong>{name}</strong><ArrowRight size={17}/>
    </button>;
  })}</div>;
}

export function ChatSendButton({ disabled }: { disabled: boolean }) {
  const { locale } = usePreferences();
  return <button type="submit" className="model-chat-send" aria-label={locale === 'ru' ? 'Отправить' : 'Send'} disabled={disabled}>
    <ArrowUp size={21}/>
  </button>;
}

export function ModelPicker({ label, family, models, value, disabled, select }: {
  label: string; family: ChatFamily; models: { id: string }[]; value?: string; disabled: boolean; select: (model: string) => void;
}) {
  return <Select.Root value={value ?? ''} disabled={disabled || !models.length} onValueChange={select}>
    <Select.Trigger data-tour-target="chatModel" className="model-chat-select" aria-label={label} title={value ?? label}>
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

import { Boxes, Image } from 'lucide-react';
import { ChatGptIcon, ClaudeIcon, GeminiIcon } from './ModelIcons';
import deepseek from './planet/deepseek.svg';
import grok from './planet/grok.svg';
import kimi from './planet/kimi.svg';

export function FamilyMark({ family }: { family?: string }) {
  const icon = family === 'DeepSeek' ? deepseek : family === 'Grok' ? grok : family === 'Kimi' ? kimi : null;
  return <span aria-hidden="true" className="family-mark">
    {family === 'Claude' ? <ClaudeIcon size={28}/> : family === 'GPT' ? <ChatGptIcon size={28}/> :
      family === 'Gemini' ? <GeminiIcon size={28}/> : icon ? <img src={icon} width="28" height="28" alt=""/> :
      family === 'Images' ? <Image/> : family ? family.charAt(0) : <Boxes/>}
  </span>;
}

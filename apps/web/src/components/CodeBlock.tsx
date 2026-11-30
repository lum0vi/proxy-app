import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePreferences } from '../lib/preferences';

export function CopyButton({ value, iconOnly = false }: { value: string; iconOnly?: boolean }) {
  const { t, locale } = usePreferences();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
    timer.current = window.setTimeout(() => setState('idle'), 2200);
  }

  const label = state === 'copied' ? t('copied') : state === 'failed'
    ? (locale === 'ru' ? 'Не удалось скопировать' : 'Copy failed') : (locale === 'ru' ? 'Копировать' : 'Copy');

  return <button className={iconOnly ? 'icon-button model-chat-copy' : 'button small ghost'} type="button"
    title={iconOnly ? label : undefined} onClick={() => void copy()}>
    {state === 'copied' ? <Check size={15} aria-hidden="true"/> : <Copy size={15} aria-hidden="true"/>}
    <span aria-live="polite" className={iconOnly ? 'sr-only' : undefined}>{label}</span>
  </button>;
}

function HighlightedCode({ code }: { code: string }) {
  // Color our small JSON/TOML/JS examples as React text, never injected HTML.
  const tokens = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\/\/[^\n]*|#[^\n]*)|(^\[[\w.-]+\])|(\b(?:const|let|import|from|new|await|while|if|throw|return|true|false|null)\b)|(\b\d+(?:\.\d+)?\b)/gm;
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of code.matchAll(tokens)) {
    parts.push(code.slice(end, match.index));
    const type = match[1] ? (/^\s*:/.test(code.slice(match.index + match[0].length)) ? 'key' : 'string')
      : match[2] ? 'comment' : match[3] ? 'section' : match[4] ? 'keyword' : 'number';
    parts.push(<span className={`code-token-${type}`} key={match.index}>{match[0]}</span>);
    end = match.index + match[0].length;
  }
  parts.push(code.slice(end));
  return <>{parts}</>;
}

export function CodeBlock({ code, label, highlight = false }: { code: string; label: string; highlight?: boolean }) {
  return <div className="code-block">
    <div className="code-block-head"><span>{label}</span><CopyButton value={code}/></div>
    <pre tabIndex={0}><code>{highlight ? <HighlightedCode code={code}/> : code}</code></pre>
  </div>;
}

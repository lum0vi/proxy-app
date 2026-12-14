import { SlidersHorizontal } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { usePreferences } from '../lib/preferences';

const languages = [['ru', 'Русский'], ['en', 'English']] as const;
const themes = ['SYSTEM', 'LIGHT', 'DARK'] as const;

export function PreferenceControls() {
  const { locale, setLocale, theme, setTheme, t } = usePreferences();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const controls = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !controls.current?.contains(event.target)) setOpen(false);
    }

    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [open]);

  return <div className="preference-controls" ref={controls} onKeyDown={event => {
    if (event.key !== 'Escape' || !open) return;
    event.stopPropagation();
    setOpen(false);
    trigger.current?.focus();
  }} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button type="button" className="icon-button" ref={trigger} aria-label={t('siteSettings')} title={t('siteSettings')}
      aria-controls={panelId} aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <SlidersHorizontal size={17} aria-hidden="true"/>
    </button>
    <div id={panelId} className="preference-panel" hidden={!open}>
      <div role="group" aria-label={t('language')}>
        <p>{t('language')}</p>
        <div className="segmented">
          {languages.map(([value, label]) => <button type="button" key={value} lang={value} aria-pressed={locale === value}
            className={locale === value ? 'active' : ''} onClick={() => setLocale(value)}>{label}</button>)}
        </div>
      </div>
      <div role="group" aria-label={t('theme')}>
        <p>{t('theme')}</p>
        <div className="segmented">
          {themes.map(value => <button type="button" key={value} aria-pressed={theme === value}
            className={theme === value ? 'active' : ''} onClick={() => setTheme(value)}>{t(value.toLowerCase())}</button>)}
        </div>
      </div>
    </div>
  </div>;
}

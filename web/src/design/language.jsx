import React from 'react';
import { useTranslation } from 'react-i18next';
import { Icons } from './icons.jsx';
import { LANGUAGE_OPTIONS } from '../i18n.js';

// 语言名用各自的写法，不跟着界面语言翻译。顶栏和登录页右上角共用这套下拉切换器。
export function LanguageChoices() {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const wrapRef = React.useRef(null);
  const current = i18n.language;
  const active = LANGUAGE_OPTIONS.find((l) => l.id === current) || LANGUAGE_OPTIONS[0];

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="lang-switch" ref={wrapRef}>
      <button
        type="button"
        className={`btn ghost lang-trigger ${open ? 'open' : ''}`}
        aria-label={t('shell.language')}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Icons.Globe size={14}/>
        <span className="lang-trigger-label">{active.label}</span>
        <Icons.Chevron size={11} className={`lang-chev ${open ? 'open' : ''}`}/>
      </button>
      {open && (
        <div className="lang-popover" role="listbox" aria-label={t('shell.language')}>
          {LANGUAGE_OPTIONS.map((lng) => {
            const selected = active.id === lng.id;
            return (
              <button
                key={lng.id}
                type="button"
                role="option"
                aria-selected={selected}
                className={`user-mi lang-option ${selected ? 'active' : ''}`}
                onClick={() => {
                  i18n.changeLanguage(lng.id);
                  setOpen(false);
                }}
              >
                <span>{lng.label}</span>
                {selected && <Icons.Check size={13} className="lang-check"/>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

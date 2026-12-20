import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, GraduationCap, X } from 'lucide-react';
import type { InstitutionId } from '../types';
import { academyName } from './model';

export function MobileAcademyPicker({
  institutions,
  selected,
  onChange,
}: {
  institutions: InstitutionId[];
  selected: InstitutionId;
  onChange: (institution: InstitutionId) => void;
}) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const selectedOption = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    const returnFocus = trigger.current;
    if (!open || !element) return;
    if (typeof element.showModal === 'function') element.showModal();
    else element.setAttribute('open', '');
    selectedOption.current?.focus();
    return () => {
      if (element.open && typeof element.close === 'function') element.close();
      else element.removeAttribute('open');
      returnFocus?.focus();
    };
  }, [open]);
  const close = () => {
    setOpen(false);
  };
  if (institutions.length < 2)
    return <span className="mobile-academy-pill">{academyName(selected)}</span>;
  return (
    <>
      <button
        ref={trigger}
        className="mobile-academy-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span className="mobile-academy-icon">
          <GraduationCap size={21} />
        </span>
        <span className="mobile-academy-value">
          <small>Academy</small>
          <strong>{academyName(selected)}</strong>
        </span>
        <ChevronDown size={20} />
      </button>
      {open && (
        <dialog
          ref={dialog}
          className="mobile-academy-sheet"
          aria-labelledby={titleId}
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div className="mobile-sheet-inner">
            <div className="mobile-sheet-handle" aria-hidden="true" />
            <div className="mobile-sheet-title">
              <h2 id={titleId}>Select academy</h2>
              <button aria-label="Close academy picker" onClick={close}>
                <X size={19} />
              </button>
            </div>
            <p>Choose the academy you want to view.</p>
            <div className="mobile-academy-options">
              {institutions.map((institution) => (
                <button
                  key={institution}
                  ref={institution === selected ? selectedOption : undefined}
                  aria-pressed={institution === selected}
                  onClick={() => {
                    onChange(institution);
                    close();
                  }}
                >
                  <span className="mobile-academy-icon">
                    <GraduationCap size={20} />
                  </span>
                  <strong>{academyName(institution)}</strong>
                  {institution === selected && <Check size={20} aria-label="Selected" />}
                </button>
              ))}
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}

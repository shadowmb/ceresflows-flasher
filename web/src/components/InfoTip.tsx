import React, { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';

interface Props {
  text: string;
  align?: 'left' | 'right';
}

export const InfoTip: React.FC<Props> = ({ text, align = 'left' }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  return (
    <span ref={wrapRef} className="relative inline-flex items-center align-middle">
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label="Info"
        className={`p-0.5 rounded-full transition cursor-pointer ${
          open ? 'text-emerald-300 bg-emerald-500/20' : 'text-slate-400 hover:text-emerald-300 hover:bg-slate-800'
        }`}
      >
        <Info className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span
          onClick={(e) => e.stopPropagation()}
          className={`absolute z-40 bottom-full mb-2 w-64 sm:w-72 p-3 rounded-xl bg-slate-900 border border-emerald-500/40 shadow-2xl text-[11px] leading-relaxed font-normal text-slate-200 normal-case tracking-normal ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {text}
        </span>
      )}
    </span>
  );
};

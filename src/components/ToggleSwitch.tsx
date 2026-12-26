import React from 'react';

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
}

export function ToggleSwitch({ checked, onChange, ariaLabel, disabled }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded border p-0.5 transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-40 ${
        checked
          ? 'border-cyan-400/80 bg-cyan-500/20'
          : 'border-[#252d3b] bg-[#10151e]'
      }`}
    >
      <span
        className={`h-4 w-4 rounded-[3px] transition-transform duration-150 ${
          checked
            ? 'translate-x-5 bg-cyan-400'
            : 'translate-x-0 bg-slate-500'
        }`}
      />
    </button>
  );
}

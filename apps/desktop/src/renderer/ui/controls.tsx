import type { ButtonHTMLAttributes, ComponentProps, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { useId } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  // The primary action carries the pixel offset; it presses down when clicked.
  primary:
    'bg-accent text-accent-ink border border-ink/70 shadow-pixel hover:brightness-110 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:shadow-none',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-sunken',
  ghost: 'text-ink hover:bg-sunken border border-transparent',
  danger: 'bg-surface text-block border border-block/50 hover:bg-block-soft',
};

interface ButtonProps extends ComponentProps<'button'> {
  variant?: Variant;
  size?: 'sm' | 'md';
  icon?: ReactNode;
  busy?: boolean;
}

export function Button({ variant = 'secondary', size = 'md', icon, busy, className = '', children, disabled, type, ...rest }: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`no-drag inline-flex shrink-0 items-center justify-center gap-1.5 rounded-sm font-medium whitespace-nowrap transition-[filter,background-color] disabled:cursor-not-allowed disabled:opacity-50 ${
        size === 'sm' ? 'h-7 px-2.5 text-sm' : 'h-9 px-3.5 text-base'
      } ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {icon ? <span className="-ml-0.5 flex shrink-0 [&>svg]:size-4">{icon}</span> : null}
      {children}
    </button>
  );
}

export function IconButton({ label, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`no-drag inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-muted hover:bg-sunken hover:text-ink disabled:opacity-40 [&>svg]:size-4 ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

const INPUT =
  'no-drag rounded-sm border border-line-strong bg-surface px-2.5 text-base text-ink placeholder:text-faint focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent/40 disabled:bg-sunken disabled:text-muted';

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      {children(id)}
      {error ? <p className="text-sm text-block">{error}</p> : hint ? <p className="text-sm text-muted">{hint}</p> : null}
    </div>
  );
}

/** Inputs fill their container unless the caller gives an explicit width. */
const width = (className: string) => (/(^|\s)w-/.test(className) ? '' : 'w-full');

export function TextInput({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${INPUT} ${width(className)} h-9 ${className}`} {...rest} />;
}

export function TextArea({ className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${INPUT} ${width(className)} resize-y py-2 leading-relaxed ${className}`} {...rest} />;
}

export function Select({ className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`${INPUT} ${width(className)} h-9 pr-7 ${className}`} {...rest}>
      {children}
    </select>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`no-drag relative h-5 w-9 shrink-0 rounded-full border transition-colors disabled:opacity-50 ${checked ? 'border-accent bg-accent' : 'border-line-strong bg-sunken'}`}
    >
      <span className={`absolute top-0.5 size-3.5 rounded-full bg-surface shadow-sm transition-[left] ${checked ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (next: T) => void; options: { value: T; label: string; icon?: ReactNode }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="no-drag inline-flex rounded-sm border border-line-strong bg-sunken p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={`inline-flex h-7 items-center gap-1.5 rounded-xs px-2.5 text-sm font-medium ${
            option.value === value ? 'bg-surface text-ink shadow-[0_0_0_1px_var(--line-strong)]' : 'text-muted hover:text-ink'
          }`}
        >
          {option.icon ? <span className="[&>svg]:size-3.5">{option.icon}</span> : null}
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-xs border border-line-strong bg-surface px-1 text-xs font-medium text-muted">{children}</kbd>;
}

import { useId, type InputHTMLAttributes } from 'react';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  readonly id?: string;
  readonly label: string;
  readonly hint?: string;
  readonly error?: string;
}

export function TextField({
  id,
  label,
  hint,
  error,
  className,
  required,
  'aria-describedby': ariaDescribedBy,
  ...inputProps
}: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = [hint ? hintId : undefined, error ? errorId : undefined, ariaDescribedBy]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={['orvynd-field', className].filter(Boolean).join(' ')}>
      <label className="orvynd-label" htmlFor={inputId}>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </label>
      <input
        {...inputProps}
        id={inputId}
        required={required}
        className="orvynd-input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        aria-errormessage={error ? errorId : undefined}
      />
      {hint ? (
        <p className="orvynd-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="orvynd-error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

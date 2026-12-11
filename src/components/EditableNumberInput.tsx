import React, { forwardRef, useState } from 'react';

type Props = React.InputHTMLAttributes<HTMLInputElement>;

/** Keep the user's draft while a controlled numeric field is being edited.
 * Some forms normalize an empty value or a partial number immediately; that
 * must not make the old digit reappear before the replacement is complete.
 */
export const EditableNumberInput = forwardRef<HTMLInputElement, Props>(function EditableNumberInput(
  { value, onChange, onFocus, onBlur, ...props }, ref,
) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  if (value === undefined) return <input {...props} ref={ref} type="number" onChange={onChange} onFocus={onFocus} onBlur={onBlur} />;
  return <input
    {...props}
    ref={ref}
    type="number"
    value={editing ? draft : value ?? ''}
    onFocus={event => { setDraft(event.currentTarget.value); setEditing(true); onFocus?.(event); }}
    onChange={event => { setDraft(event.currentTarget.value); onChange?.(event); }}
    onBlur={event => { setEditing(false); onBlur?.(event); }}
  />;
});

import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import MoneyInput from './MoneyInput';

describe('MoneyInput', () => {
  it.each(['0', '0,00', '0.00'])('restores untouched %s without changing the stored value', (value) => {
    const onChange = vi.fn();
    render(<MoneyInput aria-label="Депозит" value={value} onChange={onChange} required />);
    const field = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.focus(field);
    expect(field.value).toBe('');
    expect(field.validity.valid).toBe(true);
    fireEvent.blur(field);
    expect(field.value).toBe(value);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('selects a nonzero amount and keeps the typed decimal value after blur', () => {
    function Field() {
      const [value, setValue] = useState('30000,10');
      return <MoneyInput aria-label="Депозит" value={value} onChange={(event) => setValue(event.target.value)} />;
    }
    render(<Field />);
    const field = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.focus(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, '30000,10'.length]);
    expect(field.inputMode).toBe('decimal');
    fireEvent.change(field, { target: { value: '25,99' } });
    fireEvent.blur(field);
    expect(field.value).toBe('25,99');
  });
});

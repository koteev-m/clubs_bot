import { useRef, useState, type ComponentPropsWithoutRef } from 'react';

type Props = Omit<ComponentPropsWithoutRef<'input'>, 'value' | 'type'> & { value: string };

function isZero(value: string) {
  return /^[+-]?0+(?:[.,]0+)?$/.test(value.replace(/\s/gu, ''));
}

export default function MoneyInput({
  value, inputMode = 'decimal', required, onChange, onFocus, onBlur, onMouseDown, onMouseUp, ...props
}: Props) {
  const [untouchedZero, clearZero] = useState(false);
  const firstMouseUp = useRef(false);
  const showEmpty = untouchedZero && isZero(value);
  return <input {...props} type="text" inputMode={inputMode}
    required={required && !showEmpty} value={showEmpty ? '' : value}
    onMouseDown={(event) => {
      firstMouseUp.current = event.currentTarget !== document.activeElement;
      onMouseDown?.(event);
    }}
    onMouseUp={(event) => {
      if (firstMouseUp.current) event.preventDefault();
      firstMouseUp.current = false;
      onMouseUp?.(event);
    }}
    onFocus={(event) => {
      if (isZero(value)) clearZero(true);
      else event.currentTarget.select();
      onFocus?.(event);
    }}
    onBlur={(event) => {
      firstMouseUp.current = false;
      clearZero(false);
      onBlur?.(event);
    }}
    onChange={(event) => {
      clearZero(false);
      onChange?.(event);
    }}
  />;
}

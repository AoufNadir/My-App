// V28-2 (owner): « MAX » inside an amount or quantity field with a known limit. It fills the field only when pressed.
export const maxValueText = (value: number): string => String(Math.max(0, Math.round(value * 100) / 100));

export function MaxButton({ value, onPick, className = '' }: { value: number; onPick: (text: string) => void; className?: string }) {
    const disabled = !(value > 0);
    return (<button type="button" data-testid="max-button" disabled={disabled} onClick={() => onPick(maxValueText(value))}
        className={`absolute inset-y-0 left-1 my-auto flex h-8 items-center rounded-button border border-primary/40 bg-primary/5 px-2 text-xs font-bold text-primary disabled:opacity-40 ${className}`}>MAX</button>);
}

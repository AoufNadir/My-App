import React from 'react';
import { Label } from './Label';
import { NumberInput, numberEcho } from './NumberInput';
import type { MoneyCurrency } from '../../pages/shared/pageFormat';
import { useLanguage } from '../../contexts/LanguageContext';
type Props = {
    label: string;
    value: string;
    onChange: (val: string) => void;
    currency?: MoneyCurrency;
    hint?: React.ReactNode;
    error?: React.ReactNode;
    placeholder?: string;
    onMax?: () => void;
    maxLabel?: string;
    maxDisabled?: boolean;
    className?: string;
    autoFocus?: boolean;
    onBlur?: () => void;
    readOnly?: boolean;
};
/**
 * Unified money input field that wraps Label + NumberInput + Hint + Error.
 * Use for any monetary amount input across the app for consistent UX.
 *
 * Supports math expressions (via NumberInput), currency suffix in label,
 * inline error messages, and an optional MAX button.
 */
export function MoneyField({ label, value, onChange, currency, hint, error, placeholder = '0.00', onMax, maxLabel, maxDisabled = false, className = '', autoFocus, onBlur, readOnly = false }: Props) {
    const { t, lang } = useLanguage();
    // V30-4: the readable amount sits right under the field; the hint goes one line lower instead of under it.
    const below = (hint || error) && numberEcho(value, lang) ? 'mt-5' : 'mt-1';
    const subtleText = 'text-neutral-500';
    const fullLabel = currency ? `${label} (${currency})` : label;
    const hasError = Boolean(error);
    return (<div className={className}>
            <Label>{fullLabel}</Label>
            <div className="relative">
                <NumberInput value={value} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} autoFocus={autoFocus} placeholder={placeholder} readOnly={readOnly} className={`min-h-input w-full rounded-button border border-border-strong px-3 py-2 text-neutral-900 ${readOnly ? 'bg-surface-muted text-neutral-700' : 'bg-surface'} ${hasError ? 'border-danger ring-1 ring-danger' : ''} ${onMax ? 'pe-20' : ''}`}/>
                {onMax && (<button type="button" onClick={onMax} disabled={maxDisabled} className={`absolute end-1 top-1/2 flex h-button-sm min-w-button-sm -translate-y-1/2 items-center justify-center rounded-button px-2 text-xs font-bold transition-colors ${maxDisabled
                ? 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                : 'bg-primary text-white hover:bg-primary-dark'}`}>
                        {maxLabel ?? t('common.max')}
                    </button>)}
            </div>
            {error ? (<p className={`${below} text-xs font-medium text-danger`}>{error}</p>) : hint ? (<p className={`${below} text-xs ${subtleText}`}>{hint}</p>) : null}
        </div>);
}

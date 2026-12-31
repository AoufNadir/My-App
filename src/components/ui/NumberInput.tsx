import React, { useDeferredValue, useMemo } from 'react';
import { Input } from './Input';
import { useLanguage } from '../../contexts/LanguageContext';
import { evaluateNumericExpression } from '../../utils';
import { amountInWords } from '../../utils/readableAmount';

/** What is written just under the field: the result of a sum, a big number made readable, or an error; null for nothing. */
export function numberEcho(value: string, lang: 'fr' | 'ar') {
    if (!value) {
        return null;
    }
    const evalResult = evaluateNumericExpression(value);
    if (!evalResult.success) {
        return { error: evalResult.error };
    }
    if (evalResult.value !== undefined && evalResult.value.toString() !== value.replace(/,/g, '.') && /[^\d.,\s]/.test(value)) {
        return { value: evalResult.value };
    }
    // V23-1: a plain big number is shown back readable, so a zero too many or too few is seen.
    if (evalResult.value === undefined) return null;
    const words = amountInWords(evalResult.value, lang);
    const echo = evalResult.value.toString() !== value.replace(/,/g, '.');
    return words || echo ? { echo, plain: evalResult.value, words } : null;
}

export const NumberInput = ({ value, onChange, className, ...props }: {
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
} & React.InputHTMLAttributes<HTMLInputElement>) => {
    const { t, lang } = useLanguage();
    const deferredValue = useDeferredValue(value);
    const result = useMemo(() => numberEcho(deferredValue, lang), [deferredValue, lang]);
    return (<div className="relative">
            <Input inputMode="decimal" enterKeyHint="done" autoComplete="off" dir="ltr" value={value} onChange={onChange} {...props} className={[className, 'rtl:text-right'].filter(Boolean).join(' ')}/>
            {result && (<div className="absolute end-2 bottom-[-18px] text-xs">
                    {'error' in result && result.error && <span className="text-danger">{t(result.error as string)}</span>}
                    {'plain' in result && result.plain !== undefined && (<span className="text-neutral-400">{result.echo && <>= {result.plain.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</>}{result.words && <span data-readable-amount="" className="font-semibold text-primary">{result.echo ? ` · ${result.words}` : `${result.plain.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} · ${result.words}`}</span>}</span>)}
                    {'value' in result && result.value !== undefined && !('error' in result && result.error) && (<span className="text-neutral-400">= {result.value.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</span>)}
                </div>)}
        </div>);
};

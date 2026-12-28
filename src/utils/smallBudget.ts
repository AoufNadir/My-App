// V12-13: the monthly budget of small expenses, kept on this phone. Apart from its settings window, so Home reads it without loading that window.
export const SMALL_BUDGET_KEY = 'app_small_expense_budget';
export function readSmallBudget(): number {
    try {
        const value = Number(localStorage.getItem(SMALL_BUDGET_KEY));
        return Number.isFinite(value) && value > 0 ? value : 0;
    }
    catch {
        return 0;
    }
}

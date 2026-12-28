// V29-3: what keeps the opening light. The source is read, as nothing here can be rendered without a browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { translations } from '../translations';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const main = read('../MainApp.tsx');
const html = read('../../index.html');
const content = read('../AppContent.tsx');

// Windows that are not on screen at opening are never part of the first files.
for (const name of ['RmbTradeDialog', 'DayCloseSheet', 'OnboardingFlow', 'HabitsSettings', 'MainTransactionDialog']) {
    assert.doesNotMatch(main, new RegExp(`^import (?!type).*/${name}';`, 'm'), `${name} is loaded only when needed`);
}
assert.doesNotMatch(content, /^import .*ClientPortalPage/m);
// A window kept for later is drawn only while it is open: otherwise it would be fetched at once.
assert.match(main, /\{tradeWin && \(<Suspense/);
assert.match(main, /\{dayClose && isDayCloseOpen && \(<Suspense/);
// The app's code is asked for while the sign-in is checked.
assert.match(content, /^const mainAppImport = import\('\.\/MainApp'\);$/m);

// The first line shown says what the app itself says, in the language of the phone.
assert.ok(html.includes(translations.ar.common.loading));
assert.ok(html.includes(translations.fr.common.loading));
// The fonts do not hold the opening, and the reports wait for them.
assert.match(html, /id="app-fonts"[^>]*media="print" onload="this\.media='all'" onerror="this\.media='all'"/);
assert.equal(read('../components/reports/reportPdf.ts').match(/await appFontsLoaded\(\)/g)?.length, 3);

console.log('openingSpeed: ok');

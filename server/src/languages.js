// Languages Afara accepts as input or output.
// `launch: true` marks the five launch languages that are tested with native speakers.

export const LANGUAGES = [
  { code: 'en', name: 'English', native: 'English', launch: true },
  { code: 'fr', name: 'French', native: 'Français', launch: true },
  { code: 'ja', name: 'Japanese', native: '日本語', launch: true },
  { code: 'es', name: 'Spanish', native: 'Español', launch: true },
  { code: 'yo', name: 'Yoruba', native: 'Yorùbá', launch: true },
  { code: 'af', name: 'Afrikaans', native: 'Afrikaans' },
  { code: 'am', name: 'Amharic', native: 'አማርኛ' },
  { code: 'ar', name: 'Arabic', native: 'العربية' },
  { code: 'bn', name: 'Bengali', native: 'বাংলা' },
  { code: 'cs', name: 'Czech', native: 'Čeština' },
  { code: 'da', name: 'Danish', native: 'Dansk' },
  { code: 'de', name: 'German', native: 'Deutsch' },
  { code: 'el', name: 'Greek', native: 'Ελληνικά' },
  { code: 'fa', name: 'Persian', native: 'فارسی' },
  { code: 'fi', name: 'Finnish', native: 'Suomi' },
  { code: 'ha', name: 'Hausa', native: 'Hausa' },
  { code: 'he', name: 'Hebrew', native: 'עברית' },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी' },
  { code: 'hu', name: 'Hungarian', native: 'Magyar' },
  { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia' },
  { code: 'ig', name: 'Igbo', native: 'Igbo' },
  { code: 'it', name: 'Italian', native: 'Italiano' },
  { code: 'ko', name: 'Korean', native: '한국어' },
  { code: 'ms', name: 'Malay', native: 'Bahasa Melayu' },
  { code: 'nl', name: 'Dutch', native: 'Nederlands' },
  { code: 'no', name: 'Norwegian', native: 'Norsk' },
  { code: 'pl', name: 'Polish', native: 'Polski' },
  { code: 'pt', name: 'Portuguese', native: 'Português' },
  { code: 'ro', name: 'Romanian', native: 'Română' },
  { code: 'ru', name: 'Russian', native: 'Русский' },
  { code: 'so', name: 'Somali', native: 'Soomaali' },
  { code: 'sv', name: 'Swedish', native: 'Svenska' },
  { code: 'sw', name: 'Swahili', native: 'Kiswahili' },
  { code: 'ta', name: 'Tamil', native: 'தமிழ்' },
  { code: 'te', name: 'Telugu', native: 'తెలుగు' },
  { code: 'th', name: 'Thai', native: 'ไทย' },
  { code: 'tl', name: 'Tagalog', native: 'Tagalog' },
  { code: 'tr', name: 'Turkish', native: 'Türkçe' },
  { code: 'uk', name: 'Ukrainian', native: 'Українська' },
  { code: 'ur', name: 'Urdu', native: 'اردو' },
  { code: 'vi', name: 'Vietnamese', native: 'Tiếng Việt' },
  { code: 'xh', name: 'Xhosa', native: 'isiXhosa' },
  { code: 'zh', name: 'Chinese', native: '中文' },
  { code: 'zu', name: 'Zulu', native: 'isiZulu' },
];

const CODES = new Set(LANGUAGES.map((l) => l.code));

export function isSupported(code) {
  return typeof code === 'string' && CODES.has(code);
}

export function languageName(code) {
  return LANGUAGES.find((l) => l.code === code)?.name ?? code;
}

// Spoken commands. A final phrase that matches one of these (after trimming
// punctuation and case) is sent as a command instead of being translated.
// Only languages whose phrases have been checked are listed; Yoruba and
// Japanese commands should be added after native-speaker review.
export const COMMANDS = {
  en: { 'new line': 'new_line', 'delete that': 'delete_that', 'full stop': 'full_stop' },
  fr: { 'nouvelle ligne': 'new_line', 'à la ligne': 'new_line', 'efface ça': 'delete_that', 'point final': 'full_stop' },
  es: { 'nueva línea': 'new_line', 'borra eso': 'delete_that', 'punto final': 'full_stop' },
};

export function matchCommand(lang, text) {
  const table = COMMANDS[lang];
  if (!table || typeof text !== 'string') return null;
  const key = text.toLowerCase().replace(/[.!?¡¿,;:]+/g, '').replace(/\s+/g, ' ').trim();
  return table[key] ?? null;
}

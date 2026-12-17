import { createContext } from "react";

import { de } from "./de.ts";
import { en, type MessageId } from "./en.ts";

// Makes react-intl accept only message ids that exist.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace FormatjsIntl {
    interface Message {
      ids: MessageId;
    }
  }
}

export type Language = "de" | "en";

export const MESSAGES: Record<Language, Record<MessageId, string>> = { de, en };

/** The static pages in public/. */
export const LEGAL_PAGES: Record<Language, { privacy: string; terms: string }> =
  {
    de: { privacy: "/datenschutz.html", terms: "/nutzungsbedingungen.html" },
    en: { privacy: "/privacy.html", terms: "/terms.html" },
  };

const LANGUAGE_KEY = "pixelworld.language";

const isLanguage = (value: unknown): value is Language =>
  value === "de" || value === "en";

/** The language chosen before, else the first one the browser asks for that we have. */
export function initialLanguage(): Language {
  const chosen = localStorage.getItem(LANGUAGE_KEY);
  if (isLanguage(chosen)) return chosen;
  const wanted = navigator.languages.map((tag) => tag.slice(0, 2));
  return wanted.find(isLanguage) ?? "en";
}

export function rememberLanguage(language: Language) {
  localStorage.setItem(LANGUAGE_KEY, language);
}

export const LanguageContext = createContext<{
  language: Language;
  setLanguage: (language: Language) => void;
}>({ language: "en", setLanguage: () => {} });

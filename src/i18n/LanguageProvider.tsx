import { type ReactNode, useEffect, useState } from "react";
import { IntlProvider } from "react-intl";

import ui from "../ui/ui.module.css";
import {
  initialLanguage,
  LanguageContext,
  MESSAGES,
  rememberLanguage,
} from "./language.ts";

/** Tags that can be used in every message. */
const RICH_TEXT = {
  b: (chunks: ReactNode) => <strong>{chunks}</strong>,
  kbd: (chunks: ReactNode) => <kbd className={ui.kbd}>{chunks}</kbd>,
};

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(initialLanguage);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const choose = (next: typeof language) => {
    rememberLanguage(next);
    setLanguage(next);
  };

  return (
    <LanguageContext value={{ language, setLanguage: choose }}>
      <IntlProvider
        locale={language}
        messages={MESSAGES[language]}
        defaultRichTextElements={RICH_TEXT}
      >
        {children}
      </IntlProvider>
    </LanguageContext>
  );
}

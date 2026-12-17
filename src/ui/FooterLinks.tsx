import { use } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import { LanguageContext, LEGAL_PAGES } from "../i18n/language.ts";
import styles from "./FooterLinks.module.css";

/** Legal pages and the language switch. */
export function FooterLinks({ className = "" }: { className?: string }) {
  const intl = useIntl();
  const { language, setLanguage } = use(LanguageContext);
  const other = language === "de" ? "en" : "de";

  // The pages open in a new tab, so nobody loses the game or a half-filled form.
  return (
    <nav
      className={`${styles.links} ${className}`}
      aria-label={intl.formatMessage({ id: "footer.label" })}
    >
      <a href={LEGAL_PAGES[language].privacy} target="_blank">
        <FormattedMessage id="footer.privacy" />
      </a>
      <a href={LEGAL_PAGES[language].terms} target="_blank">
        <FormattedMessage id="footer.terms" />
      </a>
      <button type="button" lang={other} onClick={() => setLanguage(other)}>
        {other === "de" ? "Deutsch" : "English"}
      </button>
    </nav>
  );
}

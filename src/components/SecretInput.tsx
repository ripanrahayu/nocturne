import { useState, type InputHTMLAttributes } from "react";
import { t } from "../lib/i18n";
import { IconEye, IconEyeOff } from "./Icons";

/**
 * A password or API-key field with a show/hide toggle, so a typo can be
 * checked instead of retyping a row of dots. Hidden by default; the toggle
 * never changes the value or autocomplete hints.
 */
export function SecretInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <div className="secret-input">
      <input {...props} type={shown ? "text" : "password"} />
      <button
        type="button"
        className="secret-toggle"
        onClick={() => setShown((v) => !v)}
        aria-label={shown ? t("secret.hide") : t("secret.show")}
        title={shown ? t("secret.hide") : t("secret.show")}
        aria-pressed={shown}
        disabled={props.disabled}
      >
        {shown ? <IconEyeOff size={16} /> : <IconEye size={16} />}
      </button>
    </div>
  );
}

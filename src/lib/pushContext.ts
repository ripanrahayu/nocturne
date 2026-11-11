import { createContext, useContext } from "react";

export interface PushRequest {
  content: string;
  /** fence language, e.g. "tsx"; "md" for a whole reply */
  lang: string;
  title?: string;
}

export interface PushContextValue {
  onPush: (req: PushRequest) => void;
}

/** null outside the chat thread, so shared views render no Push buttons. */
export const PushContext = createContext<PushContextValue | null>(null);
export const PushProvider = PushContext.Provider;

export function usePush(): PushContextValue | null {
  return useContext(PushContext);
}

/** Push a whole reply as a Markdown document, titled by its first line. */
export function pushRequestForReply(text: string): PushRequest {
  const first = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#>*\-\s`]+/, "").trim())
    .find(Boolean);
  return { content: text, lang: "md", title: first ? first.slice(0, 60) : "Reply" };
}

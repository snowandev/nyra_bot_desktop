import { useState } from "react";
import { Bookmark } from "lucide-react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "@/shared/lib/errors";
import { useMemoriesContext } from "./memoriesContext";
import type { SavedMemory } from "@/shared/types";

type Props = {
  facts: string[];
  conversationId: string;
  onResolve: (fact: string, saved: SavedMemory | null) => void;
};

// What a reply asked to remember after reading text the user didn't write: a web page or a file could have planted it,
// and a memory goes into every conversation, so the user decides
export function MemoriesProposed({ facts, conversationId, onResolve }: Props) {
  const { saveFromReply } = useMemoriesContext();
  const { t } = useTranslation();
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(fact: string) {
    setSaving(fact);
    setError(null);
    try {
      const [saved] = await saveFromReply([fact], conversationId);
      onResolve(fact, saved ?? null);
    } catch (e) {
      setError(t("memory.proposed.saveFailed", { error: errorMessage(e) }));
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="memories-proposed" aria-label={t("memory.proposed.title", { count: facts.length })}>
      <div className="memories-saved-row">
        <Bookmark size={15} strokeWidth={2} aria-hidden="true" />
        <span className="memories-saved-label">{t("memory.proposed.title", { count: facts.length })}</span>
      </div>
      <p className="memories-proposed-why">{t("memory.proposed.why")}</p>
      <ul>
        {facts.map((fact) => (
          <li key={fact}>
            <span className="memories-saved-text">{fact}</span>
            <span className="memories-proposed-actions">
              <button type="button" className="primary-button small" disabled={saving !== null} onClick={() => save(fact)}>
                {saving === fact ? t("memory.proposed.saving") : t("memory.proposed.save")}
              </button>
              <button
                type="button"
                className="outline-button small"
                disabled={saving !== null}
                onClick={() => onResolve(fact, null)}
              >
                {t("memory.proposed.discard")}
              </button>
            </span>
          </li>
        ))}
      </ul>
      {error && (
        <p className="memories-proposed-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

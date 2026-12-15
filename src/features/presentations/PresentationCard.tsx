import { Check, CircleAlert, Download, LoaderCircle, Presentation } from "lucide-react";
import { useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { CopyButton } from "@/shared/ui/CopyButton";
import { useTransientState } from "@/shared/hooks/useTransientState";
import { errorMessage } from "@/shared/lib/errors";
import { ConversationImagesContext } from "@/features/markdown/conversationImages";
import type { PresentationSpec } from "./presentations";
import { pptxOf } from "./pptxFile";
import { savePresentation } from "@/features/attachments/presentationStorage";
import { SlideThumbnail } from "./SlideThumbnail";

type Props = {
  presentation: PresentationSpec;
  // The reply is still arriving, so an unclosed presentation is being written rather than cut off
  isWriting: boolean;
  // Inside a shared image: every slide, without buttons
  isForImage?: boolean;
};

// Long decks start with their first slides, so they don't push the conversation away
const SHOWN_SLIDES = 6;

type SaveState = "idle" | "saving" | "saved" | "error";

// A presentation the model wrote, as a file with its slides: saving makes the .pptx
export function PresentationCard({ presentation, isWriting, isForImage = false }: Props) {
  const { t } = useTranslation();
  const { title, filename, slides, look, source, isComplete } = presentation;
  const images = useContext(ConversationImagesContext);
  const [isExpanded, setIsExpanded] = useState(false);
  const [state, setState, flash] = useTransientState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const isBeingWritten = !isComplete && isWriting;
  const canCollapse = !isForImage && !isBeingWritten && slides.length > SHOWN_SLIDES;
  const shown = canCollapse && !isExpanded ? slides.slice(0, SHOWN_SLIDES) : slides;
  const SaveIcon = state === "saved" ? Check : state === "error" ? CircleAlert : state === "saving" ? LoaderCircle : Download;

  async function save() {
    setState("saving");
    setError(null);
    try {
      const pptx = await pptxOf(presentation, images).catch((e: unknown) => {
        throw new Error(t("presentations.createFailed"), { cause: e });
      });
      if (await savePresentation(filename, pptx)) flash("saved");
      else setState("idle");
    } catch (e) {
      setError(errorMessage(e));
      flash("error");
    }
  }

  return (
    <section className="document-card presentation-card" aria-label={t("presentations.label", { title })}>
      <div className="document-card-header">
        <span className="document-card-icon">
          <Presentation size={18} strokeWidth={1.8} />
        </span>
        <span className="document-card-heading">
          <span className="document-card-title">{title}</span>
          <span className="document-card-meta">
            <span className="mono">{filename}</span> · {t("presentations.slides", { count: slides.length })}
          </span>
        </span>
        {isBeingWritten ? (
          <span className="document-card-writing" role="status">
            <LoaderCircle size={14} strokeWidth={2.2} className="spin" />
            {t("presentations.writing")}
          </span>
        ) : (
          !isForImage && (
            <span className="document-card-actions">
              <CopyButton text={source} label={t("presentations.copy")} showLabel />
              <button
                type="button"
                className={`copy-button with-label ${state === "saved" ? "copied" : state}`}
                title={state === "error" ? (error ?? undefined) : undefined}
                disabled={state === "saving" || slides.length === 0}
                onClick={() => void save()}
              >
                <SaveIcon size={14} strokeWidth={2} className={state === "saving" ? "spin" : undefined} aria-hidden="true" />
                <span>{t(`presentations.save.${state}`)}</span>
              </button>
            </span>
          )
        )}
      </div>
      <div className="presentation-slides">
        {shown.map((slide, i) => (
          <SlideThumbnail key={i} slide={slide} look={look} n={i + 1} />
        ))}
      </div>
      {canCollapse && (
        <button
          type="button"
          className="link-button document-card-toggle"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((open) => !open)}
        >
          {isExpanded ? t("presentations.less") : t("presentations.more")}
        </button>
      )}
    </section>
  );
}

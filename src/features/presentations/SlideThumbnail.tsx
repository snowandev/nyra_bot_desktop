import { MessageSquareText } from "lucide-react";
import { type CSSProperties, memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useConversationImage } from "@/features/markdown/conversationImages";
import { imageSrc } from "@/features/attachments/attachments";
import { textOf, type PresentationLook, type Slide, type SlideBlock } from "./presentations";
import { colorsOf, isVisual } from "./slideLayout";

type Props = { slide: Slide; look: PresentationLook; n: number };

// What a thumbnail shows of the body: enough to recognize the slide, not all of it
const SHOWN_ITEMS = 5;
const SHOWN_ROWS = 4;
const SHOWN_COLUMNS = 3;

const fontOf = (font: string) => `"${font}", system-ui, sans-serif`;

function Visual({ block }: { block: SlideBlock }) {
  const { t } = useTranslation();
  const image = useConversationImage(block.kind === "image" ? block.name : undefined);
  // A picture is megabytes of base64: its address is built once, not on every frame of the reply
  const src = useMemo(() => (image?.data ? imageSrc(image) : null), [image]);
  if (block.kind === "table") {
    return (
      <span className="slide-thumb-table" aria-label={t("presentations.table", { rows: block.rows.length })}>
        {block.rows.slice(0, SHOWN_ROWS).map((row, r) => (
          <span key={r} className={r === 0 ? "head" : ""}>
            {row.slice(0, SHOWN_COLUMNS).map((cell, c) => (
              <i key={c}>{cell}</i>
            ))}
          </span>
        ))}
      </span>
    );
  }
  if (block.kind !== "image") return null;
  return src ? (
    <img className="slide-thumb-image" src={src} alt={block.description} />
  ) : (
    <span className="slide-thumb-missing">{t("presentations.missingImage", { description: block.description || block.name })}</span>
  );
}

// A slide as the .pptx draws it, small: the same layout and colors (slideLayout.ts), in the slide's fonts when the
// computer has them
// While a deck is written its slides are read again on every frame as new objects: a thumbnail draws again only when
// what it shows changed
export const SlideThumbnail = memo(
  SlideThumbnailOf,
  (a, b) => a.n === b.n && JSON.stringify(a.slide) === JSON.stringify(b.slide) && JSON.stringify(a.look) === JSON.stringify(b.look),
);

function SlideThumbnailOf({ slide, look, n }: Props) {
  const { t } = useTranslation();
  const colors = colorsOf(slide, look);
  const style = {
    "--slide-background": `#${colors.background}`,
    "--slide-title": `#${colors.title}`,
    "--slide-text": `#${colors.text}`,
    "--slide-bar": `#${colors.bar}`,
    "--slide-headings": fontOf(look.headingsFont),
    "--slide-body": fontOf(look.bodyFont),
  } as CSSProperties;
  const text = slide.blocks.filter((b) => !isVisual(b));
  const visual = slide.blocks.find(isVisual);
  const items = text.flatMap((block) =>
    block.kind === "bullets" ? block.items.map((item) => ({ ...item, text: textOf(item.runs) })) : block.kind === "paragraph" ? [{ text: textOf(block.runs), level: 0, ordered: false, runs: [] }] : [],
  );

  return (
    <figure className={`slide-thumb ${slide.layout}`} style={style} aria-label={`${t("presentations.slide", { n })}: ${slide.title}`}>
      <div className="slide-thumb-page">
        {slide.layout === "content" ? (
          <>
            {slide.title && <b className="slide-thumb-title">{slide.title}</b>}
            {slide.title && <span className="slide-thumb-bar" aria-hidden="true" />}
            <span className={`slide-thumb-body ${visual && items.length > 0 ? "split" : ""}`}>
              {items.length > 0 && (
                <span className="slide-thumb-text">
                  {items.slice(0, SHOWN_ITEMS).map((item, i) => (
                    <span key={i} className={`slide-thumb-line level-${item.level}`}>
                      {item.text}
                    </span>
                  ))}
                </span>
              )}
              {visual && <Visual block={visual} />}
            </span>
          </>
        ) : (
          <span className="slide-thumb-cover">
            <span className="slide-thumb-bar" aria-hidden="true" />
            <span>
              <b className="slide-thumb-title">{slide.title}</b>
              {slide.subtitle && <span className="slide-thumb-subtitle">{slide.subtitle}</span>}
            </span>
          </span>
        )}
      </div>
      <figcaption>
        <span>{n}</span>
        {slide.notes && (
          <span className="slide-thumb-notes" title={t("presentations.notes")}>
            <MessageSquareText size={12} strokeWidth={2} aria-label={t("presentations.notes")} />
          </span>
        )}
      </figcaption>
    </figure>
  );
}

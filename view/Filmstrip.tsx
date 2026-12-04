import { useState } from "react";
import { slideDisplayTitle, type ProjectedDeck, type ProjectedSlide } from "../shared/deck.ts";
import type { PageSize, PredefinedLayout } from "../shared/document.ts";
import type { ShownMark } from "./MarkLayer.tsx";
import { SlideCanvas } from "./SlideCanvas.tsx";

interface FilmstripProps {
  deck: ProjectedDeck;
  pageSize: PageSize;
  selectedSlideId: string;
  busy: boolean;
  marksOf(slideId: string): ShownMark[];
  onSelectSlide(slideId: string): void;
  onAddSlide(layout: PredefinedLayout, at1: number): void;
  onDuplicateSlide(slideId: string): void;
  onDeleteSlide(slideId: string): void;
  onMoveSlide(slideId: string, to1: number): void;
}

const LAYOUT_CHOICES: Array<{ layout: PredefinedLayout; label: string }> = [
  { layout: "TITLE_AND_BODY", label: "Title & body" },
  { layout: "TITLE", label: "Title slide" },
  { layout: "SECTION_HEADER", label: "Section header" },
  { layout: "TITLE_AND_TWO_COLUMNS", label: "Two columns" },
  { layout: "TITLE_ONLY", label: "Title only" },
  { layout: "BLANK", label: "Blank" },
];

export function Filmstrip({
  deck,
  pageSize,
  selectedSlideId,
  busy,
  marksOf,
  onSelectSlide,
  onAddSlide,
  onDuplicateSlide,
  onDeleteSlide,
  onMoveSlide,
}: FilmstripProps) {
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const selectedSlide = deck.slides.find((s) => s.objectId === selectedSlideId) ?? deck.slides[0];
  const activeIndex = selectedSlide?.slideNumber ? selectedSlide.slideNumber - 1 : -1;
  const canMoveUp = Boolean(selectedSlide && !selectedSlide.deletedBy && activeIndex > 0);
  const canMoveDown = Boolean(selectedSlide && !selectedSlide.deletedBy && activeIndex !== -1 && activeIndex < deck.activeSlides.length - 1);
  const canDelete = Boolean(selectedSlide && !selectedSlide.deletedBy && (selectedSlide.addedBy || selectedSlide.duplicatedBy || deck.activeSlides.length > 1));
  const canDuplicate = Boolean(selectedSlide && !selectedSlide.deletedBy && !selectedSlide.addedBy && !selectedSlide.duplicatedBy);

  const insertAt = selectedSlide?.slideNumber ? selectedSlide.slideNumber + 1 : deck.activeSlides.length + 1;

  const badgeFor = (slide: ProjectedSlide) => {
    if (slide.deletedBy) return <span className="thumb-badge del">Del</span>;
    if (slide.addedBy) return <span className="thumb-badge add">New</span>;
    if (slide.duplicatedBy) return <span className="thumb-badge add">Dup</span>;
    if (slide.changeIds.length > 0) return <span className="thumb-badge mod">{slide.changeIds.length}</span>;
    return null;
  };

  return (
    <aside className="filmstrip" aria-label="Slides">
      <div className="filmstrip-head">
        <div className="add-slide-wrap">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => setAddMenuOpen((v) => !v)}
          >
            + Slide
          </button>
          {addMenuOpen && (
            <div className="menu layout-menu" onMouseLeave={() => setAddMenuOpen(false)}>
              {LAYOUT_CHOICES.map(({ layout, label }) => (
                <button
                  key={layout}
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onAddSlide(layout, insertAt);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="filmstrip-tools">
          <button
            type="button"
            title="Move slide up"
            aria-label="Move slide up"
            disabled={busy || !canMoveUp}
            onClick={() => selectedSlide && onMoveSlide(selectedSlide.objectId, activeIndex)}
          >
            ↑
          </button>
          <button
            type="button"
            title="Move slide down"
            aria-label="Move slide down"
            disabled={busy || !canMoveDown}
            onClick={() => selectedSlide && onMoveSlide(selectedSlide.objectId, activeIndex + 2)}
          >
            ↓
          </button>
          <button
            type="button"
            title="Duplicate slide"
            aria-label="Duplicate slide"
            disabled={busy || !canDuplicate}
            onClick={() => selectedSlide && onDuplicateSlide(selectedSlide.objectId)}
          >
            ⧉
          </button>
          <button
            type="button"
            title="Delete slide"
            aria-label="Delete slide"
            disabled={busy || !canDelete}
            onClick={() => selectedSlide && onDeleteSlide(selectedSlide.objectId)}
          >
            ×
          </button>
        </div>
      </div>

      <ol className="thumb-list">
        {deck.slides.map((slide) => {
          const active = slide.objectId === selectedSlideId;
          const title = slideDisplayTitle(slide);
          return (
            <li key={slide.objectId}>
              <button
                type="button"
                data-slide-id={slide.objectId}
                data-slide-number={slide.slideNumber ?? "deleted"}
                className={`thumb-item ${active ? "active" : ""} ${slide.deletedBy ? "deleted" : ""} ${slide.addedBy || slide.duplicatedBy ? "added" : ""}`}
                onClick={() => onSelectSlide(slide.objectId)}
              >
                <span className="thumb-num">{slide.slideNumber ?? "–"}</span>
                <div className="thumb-card">
                  <SlideCanvas slide={slide} pageSize={pageSize} thumbnail showDiffs={false} marks={marksOf(slide.objectId)} />
                  {badgeFor(slide)}
                </div>
                <span className="thumb-caption" title={title}>
                  {title}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}

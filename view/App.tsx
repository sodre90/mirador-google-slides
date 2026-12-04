import { useEffect, useMemo, useRef, useState } from "react";
import type { AppDocumentState } from "../mirador/api.ts";
import { changeSlideId, elementLabel, projectDeck, slideDisplayTitle, type ProjectedShapeElement } from "../shared/deck.ts";
import { slideIdFromUrl, type Change, type GoogleSlides, type ParagraphAlign } from "../shared/document.ts";
import { markLabel, markMessage, markNumber, MAX_MARKED_SLIDES_PER_MESSAGE, MAX_MARKS_PER_MESSAGE, type MarkTarget } from "../shared/marks.ts";
import { SIGN_IN } from "../shared/sign-in.ts";
import { Filmstrip } from "./Filmstrip.tsx";
import type { ShownMark } from "./MarkLayer.tsx";
import { markedPicture } from "./marked-picture.ts";
import { Sidebar } from "./Sidebar.tsx";
import { SlideCanvas } from "./SlideCanvas.tsx";

const BG_SWATCHES = ["#ffffff", "#f8f9fa", "#fef7e0", "#e8f0fe", "#e6f4ea", "#1f2937"];
const TEXT_SWATCHES = ["#1f1f1f", "#1a73e8", "#188038", "#b3261e", "#ffffff"];

interface DraftMark extends MarkTarget {
  key: number;
  slideId: string;
}

const distinct = <T,>(values: T[]) => [...new Set(values)];

export function App({ state }: { state: AppDocumentState<GoogleSlides> }) {
  const { document: doc, problem, task } = state;
  const busy = task?.state === "running";

  const [urlInput, setUrlInput] = useState(doc.url ?? "");
  const [quotaInput, setQuotaInput] = useState(doc.quotaProject ?? "");
  const [menuOpen, setMenuOpen] = useState(false);
  const [selectedSlideId, setSelectedSlideId] = useState<string>(() => slideIdFromUrl(doc.url) ?? "");
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [activeChangeId, setActiveChangeId] = useState<string | null>(null);
  const [showDiffs, setShowDiffs] = useState(true);
  const [notesOpen, setNotesOpen] = useState(true);
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState("");
  const [askOpen, setAskOpen] = useState(false);
  const [askQuestion, setAskQuestion] = useState("");
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 680px)").matches);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [dismissedRunId, setDismissedRunId] = useState<number | null>(null);
  const [marking, setMarking] = useState(false);
  const [draftMarks, setDraftMarks] = useState<DraftMark[]>([]);
  const [markProblem, setMarkProblem] = useState<string | null>(null);
  const [sendingMarks, setSendingMarks] = useState(false);
  const draftKeyRef = useRef(0);
  const pendingPullRef = useRef<{ url?: string; quotaProject?: string | null } | null>(null);

  const deck = useMemo(() => (doc.snapshot ? projectDeck(doc.snapshot, doc.changes) : null), [doc.snapshot, doc.changes]);

  // Keep selectedSlideId pointing at a valid slide.
  const currentSlide = useMemo(() => {
    if (!deck || deck.slides.length === 0) return null;
    return deck.slides.find((s) => s.objectId === selectedSlideId) ?? deck.activeSlides[0] ?? deck.slides[0]!;
  }, [deck, selectedSlideId]);

  useEffect(() => {
    if (currentSlide && currentSlide.objectId !== selectedSlideId) {
      setSelectedSlideId(currentSlide.objectId);
    }
  }, [currentSlide, selectedSlideId]);

  useEffect(() => {
    setUrlInput(doc.url ?? "");
    const linkedSlide = slideIdFromUrl(doc.url);
    if (linkedSlide) setSelectedSlideId(linkedSlide);
  }, [doc.url]);

  useEffect(() => {
    setQuotaInput(doc.quotaProject ?? "");
  }, [doc.quotaProject]);

  useEffect(() => {
    const pending = pendingPullRef.current;
    if (!pending || busy) return;
    if (pending.url !== undefined && doc.url === pending.url && doc.presentationId) {
      pendingPullRef.current = null;
      window.mirador.run("pull");
    } else if (pending.quotaProject !== undefined && (doc.quotaProject ?? null) === pending.quotaProject && doc.presentationId) {
      pendingPullRef.current = null;
      window.mirador.run("pull");
    }
  }, [doc.url, doc.presentationId, doc.quotaProject, busy]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 680px)");
    const update = () => {
      setNarrow(mq.matches);
      if (!mq.matches) setSheetOpen(false);
    };
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    setEditingNotes(false);
    setSelectedElementId(null);
  }, [currentSlide?.objectId]);

  const highlightedElementId = useMemo(() => {
    if (!activeChangeId) return null;
    const found = doc.changes.find((c) => c.id === activeChangeId);
    if (!found) return null;
    if (found.kind === "setText" || found.kind === "formatText" || found.kind === "deleteElement") return found.elementId;
    if (found.kind === "addTextBox") return found.newElementId;
    if (found.kind === "setTableCell") return found.tableId;
    return null;
  }, [activeChangeId, doc.changes]);

  const selectedShape: ProjectedShapeElement | null = useMemo(() => {
    if (!currentSlide || !selectedElementId) return null;
    const found = currentSlide.elements.find((el) => el.objectId === selectedElementId);
    return found && found.kind === "shape" && !found.deletedBy ? found : null;
  }, [currentSlide, selectedElementId]);

  const focusChange = (c: Change) => {
    setActiveChangeId(c.id);
    const slideId = changeSlideId(c);
    if (slideId) setSelectedSlideId(slideId);
    if (c.kind === "setText" || c.kind === "formatText" || c.kind === "deleteElement") {
      setSelectedElementId(c.elementId);
    } else if (c.kind === "addTextBox") {
      setSelectedElementId(c.newElementId);
    } else if (c.kind === "setTableCell") {
      setSelectedElementId(c.tableId);
    } else if (c.kind === "setNotes") {
      setNotesOpen(true);
    }
  };

  // Keyboard shortcuts for reviewing changes & flipping slides.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "Escape" && marking) {
        e.preventDefault();
        setMarking(false);
        return;
      }

      if (deck && currentSlide && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        const idx = deck.slides.findIndex((s) => s.objectId === currentSlide.objectId);
        if (idx !== -1) {
          const nextIdx = e.key === "ArrowLeft" ? Math.max(0, idx - 1) : Math.min(deck.slides.length - 1, idx + 1);
          if (nextIdx !== idx) {
            e.preventDefault();
            setSelectedSlideId(deck.slides[nextIdx]!.objectId);
          }
        }
        return;
      }

      if (doc.changes.length === 0) return;
      const idx = doc.changes.findIndex((c) => c.id === activeChangeId);
      if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        focusChange(doc.changes[(idx + 1) % doc.changes.length]!);
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        focusChange(doc.changes[(idx <= 0 ? doc.changes.length : idx) - 1]!);
      } else if ((e.key === "a" || e.key === "A") && idx !== -1 && !busy) {
        e.preventDefault();
        const cur = doc.changes[idx]!;
        window.mirador.apply({ op: "approve", id: cur.id, approved: !cur.approved });
      } else if ((e.key === "d" || e.key === "D") && idx !== -1 && !busy) {
        e.preventDefault();
        window.mirador.apply({ op: "drop", id: doc.changes[idx]!.id });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deck, currentSlide, doc.changes, activeChangeId, busy, marking]);

  const applyLinkAndPull = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    if (doc.url === trimmed && doc.presentationId) {
      window.mirador.run("pull");
      return;
    }
    pendingPullRef.current = { url: trimmed };
    window.mirador.apply({ op: "link", url: trimmed });
  };

  const formatSelected = (patch: Record<string, unknown>) => {
    if (!currentSlide || !selectedShape) return;
    window.mirador.apply({
      op: "formatText",
      slide: currentSlide.objectId,
      element: selectedShape.objectId,
      ...patch,
    });
  };

  const askAgentAboutSlide = async () => {
    if (!doc.snapshot || !currentSlide || !askQuestion.trim()) return;
    const slideTitle = slideDisplayTitle(currentSlide);
    const num = currentSlide.slideNumber ?? currentSlide.objectId;
    const targetDesc = selectedShape
      ? `element ${selectedShape.objectId} (${elementLabel(selectedShape)}): ${JSON.stringify(selectedShape.text)}`
      : `Slide ${num} (“${slideTitle}”)`;
    const contextLines = selectedShape
      ? []
      : currentSlide.elements
          .filter((el) => el.kind === "shape" && !el.deletedBy && el.text)
          .map((el) => `- [${el.objectId}] ${elementLabel(el)}: ${JSON.stringify((el as ProjectedShapeElement).text)}`);
    const promptText = [
      `In Google Slides presentation “${doc.snapshot.title}”, regarding ${targetDesc}:`,
      ...(contextLines.length ? contextLines : []),
      ...(currentSlide.speakerNotes ? [`Speaker notes: ${JSON.stringify(currentSlide.speakerNotes)}`] : []),
      "",
      askQuestion.trim(),
    ].join("\n");
    setAskQuestion("");
    setAskOpen(false);
    await window.mirador.prompt(promptText);
  };

  const draftNumber = (index: number) => String(doc.nextMark + index);

  const addDraftMark = (target: MarkTarget) => {
    if (!currentSlide) return;
    setMarkProblem(null);
    if (draftMarks.length >= MAX_MARKS_PER_MESSAGE) {
      setMarkProblem(`One message takes at most ${MAX_MARKS_PER_MESSAGE} marks: send these first.`);
      return;
    }
    const slides = distinct([...draftMarks.map((mark) => mark.slideId), currentSlide.objectId]);
    if (slides.length > MAX_MARKED_SLIDES_PER_MESSAGE) {
      setMarkProblem(`One message takes marks on at most ${MAX_MARKED_SLIDES_PER_MESSAGE} slides: send these first.`);
      return;
    }
    draftKeyRef.current += 1;
    setDraftMarks((drafts) => [...drafts, { ...target, key: draftKeyRef.current, slideId: currentSlide.objectId }]);
  };

  const removeDraftMark = (key: number) => {
    setMarkProblem(null);
    setDraftMarks((drafts) => drafts.filter((mark) => mark.key !== key));
  };

  const shownMarksOf = (slideId: string): ShownMark[] => [
    ...doc.marks
      .filter((mark) => !mark.done && mark.slideId === slideId)
      .map((mark) => ({
        key: mark.id,
        number: markNumber(mark),
        box: mark.box,
        draft: false,
        note: mark.note,
        onRemove: () => window.mirador.apply({ op: "removeMark", mark: mark.id }),
      })),
    ...draftMarks.flatMap((mark, index) =>
      mark.slideId === slideId
        ? [{ key: `draft-${mark.key}`, number: draftNumber(index), box: mark.box, draft: true, onRemove: () => removeDraftMark(mark.key) }]
        : [],
    ),
  ];

  /** Google's picture of each marked slide that has one, with its marks drawn on; a picture that won't load is left out. */
  const picturesOfMarks = async (numbered: Array<DraftMark & { id: string }>) => {
    if (!deck || !doc.snapshot) return [];
    const pageSize = doc.snapshot.pageSize;
    const pictured = distinct(numbered.map((mark) => mark.slideId)).flatMap((id) => deck.slides.filter((slide) => slide.objectId === id && slide.picture));
    const drawn = await Promise.all(
      pictured.map(async (slide) => {
        const marks = numbered.filter((mark) => mark.slideId === slide.objectId).map((mark) => ({ number: markNumber(mark), box: mark.box }));
        try {
          return { slideId: slide.objectId, image: await markedPicture(slide.picture!, pageSize, marks) };
        } catch {
          return null;
        }
      }),
    );
    return drawn.filter((picture) => picture !== null);
  };

  const sendMarks = async () => {
    const note = askQuestion.trim();
    if (!doc.snapshot || !deck || draftMarks.length === 0 || !note || sendingMarks) return;
    setSendingMarks(true);
    setMarkProblem(null);
    try {
      const numbered = draftMarks.map((mark, index) => ({ ...mark, id: `m${draftNumber(index)}` }));
      const pictures = await picturesOfMarks(numbered);
      window.mirador.apply({
        op: "mark",
        marks: numbered.map((mark) => ({ slide: mark.slideId, box: mark.box, element: mark.elementId, cell: mark.cell })),
        note,
      });
      const text = markMessage(
        doc.snapshot.title,
        deck,
        numbered,
        note,
        pictures.map((picture) => picture.slideId),
      );
      await window.mirador.prompt(text, { images: pictures.map((picture) => picture.image) });
      setDraftMarks([]);
      setAskQuestion("");
      setMarking(false);
      setAskOpen(false);
    } catch (error) {
      setMarkProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setSendingMarks(false);
    }
  };

  const sendToAgent = () => (draftMarks.length > 0 ? sendMarks() : askAgentAboutSlide());

  const toggleMarking = () => {
    setMarkProblem(null);
    if (!marking) setAskOpen(true);
    setMarking(!marking);
  };

  const applyQuotaProjectAndPull = () => {
    const trimmed = quotaInput.trim() || null;
    if ((doc.quotaProject ?? null) === trimmed) {
      window.mirador.run("pull");
      return;
    }
    pendingPullRef.current = { quotaProject: trimmed };
    window.mirador.apply({ op: "setQuotaProject", project: trimmed });
  };

  const taskNeedsQuotaProject =
    task?.state === "failed" &&
    Boolean(task.problem && /quota project|slides\.googleapis\.com/i.test(task.problem));

  const taskNeedsSignIn =
    task?.state === "failed" &&
    !taskNeedsQuotaProject &&
    Boolean(task.problem && /sign in|reauthentication|gcloud|account/i.test(task.problem));

  const currentSlideIdx = deck && currentSlide ? deck.slides.findIndex((s) => s.objectId === currentSlide.objectId) : -1;

  return (
    <div className="app">
      <header>
        <div className="header-left">
          <h2>{doc.snapshot ? doc.snapshot.title : "Google Slides"}</h2>
          {doc.snapshot && (
            <span className="quiet account-pill">
              {doc.snapshot.account} · {deck?.activeSlides.length ?? doc.snapshot.slides.length} slides
            </span>
          )}
        </div>

        <div className="header-right row">
          {doc.snapshot && (
            <>
              <button
                type="button"
                className={`desktop-only ${showDiffs ? "active" : ""}`}
                onClick={() => setShowDiffs((v) => !v)}
              >
                {showDiffs ? "Diffs on" : "Preview"}
              </button>
              <button type="button" className="desktop-only" disabled={busy} onClick={() => window.mirador.run("pull")}>
                Read again
              </button>
              <div className="menu-wrap">
                <button
                  type="button"
                  aria-label="More actions"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((v) => !v)}
                >
                  ⋮
                </button>
                {menuOpen && (
                  <div className="menu" onMouseLeave={() => setMenuOpen(false)}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setMenuOpen(false);
                        window.mirador.run("sign-in");
                      }}
                    >
                      {SIGN_IN}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setMenuOpen(false);
                        window.mirador.run("pull");
                      }}
                    >
                      Read again
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setShowDiffs((v) => !v);
                      }}
                    >
                      {showDiffs ? "Clean preview (hide diffs)" : "Show inline diffs"}
                    </button>
                    {doc.lastSend && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setMenuOpen(false);
                          window.mirador.run("undo-send");
                        }}
                      >
                        Undo last send
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </header>

      {problem && <p className="problem">{problem}</p>}

      {task && task.state === "running" && (
        <div className="task running row">
          <span>{task.text ?? task.title}…</span>
          <button type="button" onClick={() => window.mirador.stopTask()}>
            Stop
          </button>
        </div>
      )}

      {task && task.state === "failed" && task.problem && (
        <div className="problem row">
          <span>{task.problem}</span>
          {taskNeedsQuotaProject && (
            <div className="row">
              <input
                aria-label="Google Cloud quota project"
                placeholder="gcp-project-id"
                value={quotaInput}
                onChange={(e) => setQuotaInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") applyQuotaProjectAndPull();
                }}
              />
              <button
                type="button"
                className="primary"
                disabled={busy || !quotaInput.trim()}
                onClick={applyQuotaProjectAndPull}
              >
                Use project & retry
              </button>
            </div>
          )}
          {taskNeedsSignIn && (
            <button type="button" className="primary" onClick={() => window.mirador.run("sign-in")}>
              {SIGN_IN}
            </button>
          )}
        </div>
      )}

      {task && task.state === "done" && task.summary && dismissedRunId !== task.runId && (
        <div className="task done row">
          <span>{task.summary}</span>
          <button
            type="button"
            className="dismiss-btn"
            aria-label="Dismiss status"
            onClick={() => setDismissedRunId(task.runId)}
          >
            ×
          </button>
        </div>
      )}

      {!doc.snapshot || !deck || !currentSlide ? (
        <main className="empty-state">
          <div className="empty-card">
            <h3>Open a Google Slides presentation</h3>
            <p className="quiet">
              Paste a Google Slides link below, or ask your agent to link and pull a deck. Sign-in is shared with the Google Docs and Google Sheets plugins.
            </p>
            <div className="field-row">
              <input
                aria-label="Google Slides URL"
                className="url-input"
                placeholder="https://docs.google.com/presentation/d/…/edit"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") applyLinkAndPull();
                }}
              />
            </div>
            <div className="row">
              <button
                type="button"
                className="primary"
                disabled={busy || (!urlInput.trim() && !doc.presentationId)}
                onClick={() => {
                  if (urlInput.trim() && urlInput.trim() !== doc.url) applyLinkAndPull();
                  else window.mirador.run("pull");
                }}
              >
                Read the presentation
              </button>
              <button type="button" disabled={busy} onClick={() => window.mirador.run("sign-in")}>
                {SIGN_IN}
              </button>
            </div>
          </div>
        </main>
      ) : (
        <main className={`workspace ${narrow ? "narrow-layout" : ""}`}>
          <Filmstrip
            deck={deck}
            pageSize={doc.snapshot.pageSize}
            selectedSlideId={currentSlide.objectId}
            busy={busy}
            marksOf={shownMarksOf}
            onSelectSlide={(id) => setSelectedSlideId(id)}
            onAddSlide={(layout, at) => window.mirador.apply({ op: "addSlide", layout, at })}
            onDuplicateSlide={(slideId) => window.mirador.apply({ op: "duplicateSlide", slide: slideId })}
            onDeleteSlide={(slideId) => window.mirador.apply({ op: "deleteSlide", slide: slideId })}
            onMoveSlide={(slideId, to) => window.mirador.apply({ op: "moveSlide", slide: slideId, to })}
          />

          <section className="stage-pane" aria-label="Slide editor">
            <div className="toolbar">
              <div className="row">
                <button
                  type="button"
                  aria-label="Previous slide"
                  disabled={currentSlideIdx <= 0}
                  onClick={() => setSelectedSlideId(deck.slides[currentSlideIdx - 1]!.objectId)}
                >
                  ‹
                </button>
                <span className="slide-counter" data-testid="slide-counter">
                  {currentSlide.slideNumber !== null
                    ? `Slide ${currentSlide.slideNumber} / ${deck.activeSlides.length}`
                    : "Deleted slide"}
                </span>
                <button
                  type="button"
                  aria-label="Next slide"
                  disabled={currentSlideIdx === -1 || currentSlideIdx >= deck.slides.length - 1}
                  onClick={() => setSelectedSlideId(deck.slides[currentSlideIdx + 1]!.objectId)}
                >
                  ›
                </button>
              </div>

              <span className="divider" />

              <div className="format-group">
                <button
                  type="button"
                  disabled={busy || Boolean(currentSlide.deletedBy)}
                  onClick={() =>
                    window.mirador.apply({
                      op: "addTextBox",
                      slide: currentSlide.objectId,
                      text: "New text box",
                    })
                  }
                >
                  + Text box
                </button>

                <span className="divider" />

                <button
                  type="button"
                  aria-label="Bold"
                  className={selectedShape?.textStyle?.bold ? "active" : ""}
                  disabled={busy || !selectedShape}
                  onClick={() => formatSelected({ bold: !selectedShape?.textStyle?.bold })}
                >
                  <strong>B</strong>
                </button>
                <button
                  type="button"
                  aria-label="Italic"
                  className={selectedShape?.textStyle?.italic ? "active" : ""}
                  disabled={busy || !selectedShape}
                  onClick={() => formatSelected({ italic: !selectedShape?.textStyle?.italic })}
                >
                  <em>I</em>
                </button>
                <button
                  type="button"
                  aria-label="Underline"
                  className={selectedShape?.textStyle?.underline ? "active" : ""}
                  disabled={busy || !selectedShape}
                  onClick={() => formatSelected({ underline: !selectedShape?.textStyle?.underline })}
                >
                  <u>U</u>
                </button>
                <button
                  type="button"
                  aria-label="Decrease font size"
                  disabled={busy || !selectedShape}
                  onClick={() => formatSelected({ fontSize: Math.max(8, (selectedShape?.textStyle?.fontSize ?? 16) - 2) })}
                >
                  A−
                </button>
                <button
                  type="button"
                  aria-label="Increase font size"
                  disabled={busy || !selectedShape}
                  onClick={() => formatSelected({ fontSize: (selectedShape?.textStyle?.fontSize ?? 16) + 2 })}
                >
                  A+
                </button>

                {(["START", "CENTER", "END"] as ParagraphAlign[]).map((align) => (
                  <button
                    key={align}
                    type="button"
                    aria-label={`Align ${align.toLowerCase()}`}
                    className={selectedShape?.align === align ? "active" : ""}
                    disabled={busy || !selectedShape}
                    onClick={() => formatSelected({ align })}
                  >
                    {align === "START" ? "⟸" : align === "CENTER" ? "≡" : "⟹"}
                  </button>
                ))}

                {selectedShape && (
                  <>
                    <span className="divider" />
                    {TEXT_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        className="swatch-btn"
                        aria-label={`Text colour ${hex}`}
                        disabled={busy}
                        onClick={() => formatSelected({ color: hex })}
                      >
                        <span className="swatch" style={{ backgroundColor: hex }} />
                      </button>
                    ))}
                  </>
                )}

                {selectedElementId && !currentSlide.deletedBy && (
                  <>
                    <span className="divider" />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        window.mirador.apply({
                          op: "deleteElement",
                          slide: currentSlide.objectId,
                          element: selectedElementId,
                        });
                        setSelectedElementId(null);
                      }}
                    >
                      Delete element
                    </button>
                  </>
                )}

                <span className="divider" />
                <span className="quiet bg-label">Bg</span>
                {BG_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className="swatch-btn"
                    aria-label={`Slide background ${hex}`}
                    disabled={busy || Boolean(currentSlide.deletedBy)}
                    onClick={() =>
                      window.mirador.apply({
                        op: "setBackground",
                        slide: currentSlide.objectId,
                        color: hex,
                      })
                    }
                  >
                    <span className="swatch" style={{ backgroundColor: hex }} />
                  </button>
                ))}

                <span className="divider" />
                <button
                  type="button"
                  className={marking ? "active marking-toggle" : "marking-toggle"}
                  aria-pressed={marking}
                  title="Drag a box or click an element to mark it for the agent"
                  onClick={toggleMarking}
                >
                  Mark
                </button>
                <button
                  type="button"
                  className={askOpen ? "active" : ""}
                  onClick={() => setAskOpen((v) => !v)}
                >
                  Ask agent
                </button>
              </div>
            </div>

            {(askOpen || marking || draftMarks.length > 0) && (
              <div className="ask-popover">
                {draftMarks.length > 0 ? (
                  <ul className="mark-drafts" aria-label="Marks to send">
                    {draftMarks.map((mark, index) => (
                      <li key={mark.key}>
                        <button type="button" className="mark-number" onClick={() => setSelectedSlideId(mark.slideId)}>
                          {draftNumber(index)}
                        </button>
                        <span className="mark-place">{markLabel(deck, mark)}</span>
                        <button type="button" aria-label={`Remove mark ${draftNumber(index)}`} onClick={() => removeDraftMark(mark.key)}>
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  marking && <p className="mark-hint quiet">Drag a box, or click a text box, shape or table cell, to mark it. Marks can go on up to {MAX_MARKED_SLIDES_PER_MESSAGE} slides.</p>
                )}
                {markProblem && <p className="mark-hint problem-text">{markProblem}</p>}
                <textarea
                  rows={2}
                  aria-label={draftMarks.length > 0 ? "What the agent should do with the marks" : `Ask the agent about Slide ${currentSlide.slideNumber ?? currentSlide.objectId}`}
                  placeholder={
                    draftMarks.length > 0
                      ? `Tell the agent what to do with ${draftMarks.length === 1 ? `mark ${draftNumber(0)}` : `marks ${draftNumber(0)}–${draftNumber(draftMarks.length - 1)}`}…`
                      : selectedShape
                        ? `Ask the agent about ${elementLabel(selectedShape)} on Slide ${currentSlide.slideNumber ?? ""}…`
                        : `Ask the agent about Slide ${currentSlide.slideNumber ?? ""}…`
                  }
                  value={askQuestion}
                  onChange={(e) => setAskQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      sendToAgent();
                    }
                  }}
                />
                <div className="row">
                  <button type="button" className="primary" disabled={!askQuestion.trim() || sendingMarks} onClick={sendToAgent}>
                    {draftMarks.length > 0 ? "Send marks to agent" : "Send to agent"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAskOpen(false);
                      setMarking(false);
                      setDraftMarks([]);
                      setMarkProblem(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="stage-scroll">
              <div className="stage-frame">
                <SlideCanvas
                  slide={currentSlide}
                  pageSize={doc.snapshot.pageSize}
                  showDiffs={showDiffs}
                  busy={busy}
                  selectedElementId={selectedElementId}
                  highlightedElementId={highlightedElementId}
                  onSelectElement={(id) => setSelectedElementId(id)}
                  marks={shownMarksOf(currentSlide.objectId)}
                  marking={marking}
                  onMark={addDraftMark}
                  onCommitShapeText={(elementId, text) =>
                    window.mirador.apply({
                      op: "setText",
                      slide: currentSlide.objectId,
                      element: elementId,
                      text,
                    })
                  }
                  onCommitTableCell={(tableId, row, col, text) =>
                    window.mirador.apply({
                      op: "setTableCell",
                      slide: currentSlide.objectId,
                      table: tableId,
                      row,
                      col,
                      text,
                    })
                  }
                />
              </div>
            </div>

            <div className={`notes-pane ${notesOpen ? "open" : "collapsed"}`}>
              <div className="notes-header">
                <button type="button" className="notes-toggle" onClick={() => setNotesOpen((v) => !v)}>
                  {notesOpen ? "▾" : "▸"} Speaker notes
                  {currentSlide.notesChange && <span className="pending-dot">pending</span>}
                </button>
                {notesOpen && !editingNotes && !currentSlide.deletedBy && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setNotesDraft(currentSlide.speakerNotes);
                      setEditingNotes(true);
                    }}
                  >
                    Edit notes
                  </button>
                )}
              </div>

              {notesOpen && (
                <div className="notes-body">
                  {editingNotes ? (
                    <div className="notes-editor-wrap">
                      <textarea
                        aria-label="Speaker notes"
                        rows={3}
                        autoFocus
                        value={notesDraft}
                        onChange={(e) => setNotesDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setEditingNotes(false);
                          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            setEditingNotes(false);
                            window.mirador.apply({ op: "setNotes", slide: currentSlide.objectId, notes: notesDraft });
                          }
                        }}
                      />
                      <div className="row">
                        <button
                          type="button"
                          className="primary"
                          onClick={() => {
                            setEditingNotes(false);
                            window.mirador.apply({ op: "setNotes", slide: currentSlide.objectId, notes: notesDraft });
                          }}
                        >
                          Save notes
                        </button>
                        <button type="button" onClick={() => setEditingNotes(false)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : showDiffs && currentSlide.notesChange ? (
                    <div
                      className="notes-text"
                      data-testid="speaker-notes"
                      onDoubleClick={() => {
                        if (!busy && !currentSlide.deletedBy) {
                          setNotesDraft(currentSlide.speakerNotes);
                          setEditingNotes(true);
                        }
                      }}
                    >
                      {currentSlide.notesChange.before && <del className="diff-old">{currentSlide.notesChange.before}</del>}
                      {currentSlide.notesChange.notes ? (
                        <ins className="diff-new">{currentSlide.notesChange.notes}</ins>
                      ) : (
                        <span className="diff-cleared">(cleared)</span>
                      )}
                    </div>
                  ) : (
                    <div
                      className={`notes-text ${!currentSlide.speakerNotes ? "quiet" : ""}`}
                      data-testid="speaker-notes"
                      onDoubleClick={() => {
                        if (!busy && !currentSlide.deletedBy) {
                          setNotesDraft(currentSlide.speakerNotes);
                          setEditingNotes(true);
                        }
                      }}
                    >
                      {currentSlide.speakerNotes || "No speaker notes for this slide. Click Edit notes to add some."}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          <Sidebar
            deck={deck}
            changes={doc.changes}
            comments={doc.snapshot.comments ?? []}
            lastSend={doc.lastSend ?? null}
            activeChangeId={activeChangeId}
            busy={busy}
            narrow={narrow}
            sheetOpen={sheetOpen}
            onToggleSheet={setSheetOpen}
            onSelectChange={focusChange}
            onApprove={(id, approved) => window.mirador.apply({ op: "approve", id, approved })}
            onApproveAll={() => window.mirador.apply({ op: "approveAll", approved: true })}
            onDrop={(id) => window.mirador.apply({ op: "drop", id })}
            onSend={() => window.mirador.run("push")}
            onUndoSend={() => window.mirador.run("undo-send")}
            onAddComment={(content) =>
              window.mirador.apply({
                op: "comment",
                ...(currentSlide.slideNumber !== null ? { slide: currentSlide.slideNumber } : {}),
                content,
              })
            }
            onReplyComment={(commentId, content) => window.mirador.apply({ op: "reply", commentId, content })}
            onResolveComment={(commentId, resolved) => window.mirador.apply({ op: "resolveComment", commentId, resolved })}
          />
        </main>
      )}
    </div>
  );
}

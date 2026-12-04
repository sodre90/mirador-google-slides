import { useState } from "react";
import { changeSlideId, changeSummary, slideLabelForId, type ProjectedDeck } from "../shared/deck.ts";
import type { Change, CommentThread, LastSend } from "../shared/document.ts";

interface SidebarProps {
  deck: ProjectedDeck;
  changes: Change[];
  comments: CommentThread[];
  lastSend: LastSend | null;
  activeChangeId: string | null;
  busy: boolean;
  narrow: boolean;
  sheetOpen: boolean;
  onToggleSheet(open: boolean): void;
  onSelectChange(change: Change): void;
  onApprove(id: string, approved: boolean): void;
  onApproveAll(): void;
  onDrop(id: string): void;
  onSend(): void;
  onUndoSend(): void;
  onAddComment(content: string): void;
  onReplyComment(commentId: string, content: string): void;
  onResolveComment(commentId: string, resolved: boolean): void;
}

function truncate(s: string, max = 72): string {
  const oneLine = s.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

function changeDetail(c: Change): string | null {
  switch (c.kind) {
    case "setText":
      return `${truncate(c.before || "(empty)", 36)} → ${truncate(c.text || "(empty)", 36)}`;
    case "setTableCell":
      return `${truncate(c.before || "(empty)", 36)} → ${truncate(c.text || "(empty)", 36)}`;
    case "setNotes":
      return c.notes ? `“${truncate(c.notes, 64)}”` : c.before ? `Was: “${truncate(c.before, 52)}”` : null;
    case "formatText":
      return null;
    case "addSlide":
      return c.body ? `“${truncate(c.body, 64)}”` : c.notes ? `Notes: “${truncate(c.notes, 56)}”` : null;
    case "duplicateSlide":
      return null;
    case "deleteSlide":
      return null;
    case "moveSlide":
      return `From #${c.fromIndex + 1} to #${c.toIndex + 1}`;
    case "addTextBox":
      return c.text ? `“${truncate(c.text, 64)}”` : "(empty text box)";
    case "deleteElement":
      return c.beforeText ? `“${truncate(c.beforeText, 64)}”` : null;
    case "setBackground":
      return c.before ? `${c.before} → ${c.color}` : c.color;
    case "comment":
      return `“${truncate(c.content, 64)}”`;
    case "reply":
      return `“${truncate(c.content, 64)}”`;
    case "resolveComment":
      return c.commentId;
  }
}

export function Sidebar({
  deck,
  changes,
  comments,
  lastSend,
  activeChangeId,
  busy,
  narrow,
  sheetOpen,
  onToggleSheet,
  onSelectChange,
  onApprove,
  onApproveAll,
  onDrop,
  onSend,
  onUndoSend,
  onAddComment,
  onReplyComment,
  onResolveComment,
}: SidebarProps) {
  const [tab, setTab] = useState<"changes" | "comments">("changes");
  const [showResolved, setShowResolved] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [newCommentDraft, setNewCommentDraft] = useState("");

  const approvedCount = changes.filter((c) => c.approved).length;
  const allApproved = changes.length > 0 && approvedCount === changes.length;
  const openComments = comments.filter((t) => !t.resolved);
  const resolvedComments = comments.filter((t) => t.resolved);
  const folded = narrow && !sheetOpen;

  if (folded) {
    return (
      <aside className="sidebar narrow folded" aria-label="To send">
        <div className="slim-bar">
          <div className="row">
            <button
              type="button"
              className="slim-count"
              aria-expanded="false"
              onClick={() => {
                setTab("changes");
                onToggleSheet(true);
              }}
            >
              <span>To send</span>
              <span className="count-badge">{changes.length}</span>
              {approvedCount > 0 && <span className="approved-mini">{approvedCount} approved</span>}
            </button>
            {openComments.length > 0 && (
              <button
                type="button"
                className="slim-count"
                aria-expanded="false"
                onClick={() => {
                  setTab("comments");
                  onToggleSheet(true);
                }}
              >
                <span>Comments</span>
                <span className="count-badge">{openComments.length}</span>
              </button>
            )}
          </div>
          <div className="row slim-actions">
            {lastSend && approvedCount === 0 && (
              <button type="button" disabled={busy} title={`Undo ${lastSend.summary}`} onClick={onUndoSend}>
                Undo last send
              </button>
            )}
            <button type="button" className="primary" disabled={approvedCount === 0 || busy} onClick={onSend}>
              Send{approvedCount > 0 ? ` (${approvedCount})` : ""}
            </button>
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside className={`sidebar ${narrow ? "narrow sheet-open" : ""}`} aria-label="To send">
      {narrow && (
        <button
          type="button"
          className="sheet-handle"
          aria-label="Fold To send sheet"
          aria-expanded="true"
          onClick={() => onToggleSheet(false)}
        >
          <span className="handle-bar" />
        </button>
      )}

      <div className="sidebar-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "changes"}
          className={tab === "changes" ? "active" : ""}
          onClick={() => setTab("changes")}
        >
          To send <span className="count-badge">{changes.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "comments"}
          className={tab === "comments" ? "active" : ""}
          onClick={() => setTab("comments")}
        >
          Comments <span className="count-badge">{openComments.length}</span>
        </button>
      </div>

      {tab === "changes" ? (
        <>
          <div className="sidebar-head">
            <div className="row">
              <button type="button" disabled={changes.length === 0 || allApproved || busy} onClick={onApproveAll}>
                Approve all
              </button>
              <button type="button" className="primary" disabled={approvedCount === 0 || busy} onClick={onSend}>
                Send to Google Slides{approvedCount > 0 ? ` (${approvedCount})` : ""}
              </button>
              {lastSend && (
                <button
                  type="button"
                  className="undo-send-btn"
                  disabled={busy}
                  title={`Undo ${lastSend.summary}`}
                  onClick={onUndoSend}
                >
                  Undo last send
                </button>
              )}
            </div>
          </div>

          {changes.length === 0 ? (
            <p className="quiet sidebar-empty">
              No pending changes yet. Ask the agent to propose edits, or double-click any text box on a slide to edit directly.
            </p>
          ) : (
            <ul className="change-list">
              {changes.map((c) => {
                const detail = changeDetail(c);
                const active = activeChangeId === c.id;
                const slideId = changeSlideId(c);
                return (
                  <li
                    key={c.id}
                    data-change-id={c.id}
                    className={`change-card ${active ? "active" : ""} ${c.approved ? "approved" : ""} ${c.problem ? "conflicted" : ""}`}
                    onClick={() => {
                      onSelectChange(c);
                      if (narrow) onToggleSheet(false);
                    }}
                  >
                    <div className="card-top">
                      <span className={`author-chip ${c.author}`}>{c.author === "you" ? "You" : "Agent"}</span>
                      <span className="change-id quiet">{c.id}</span>
                      {slideId && <span className="slide-chip">{slideLabelForId(deck, slideId)}</span>}
                      {c.approved && <span className="approved-tag">Approved</span>}
                    </div>
                    <div className="card-title">{changeSummary(c, deck)}</div>
                    {detail && <div className="card-detail quiet">{detail}</div>}
                    {c.problem && <div className="card-problem">{c.problem}</div>}
                    <div className="card-actions row" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className={c.approved ? "approved-btn" : "primary"}
                        disabled={busy}
                        onClick={() => {
                          onSelectChange(c);
                          onApprove(c.id, !c.approved);
                        }}
                      >
                        {c.approved ? "Approved ✓" : "Approve"}
                      </button>
                      <button type="button" disabled={busy} onClick={() => onDrop(c.id)}>
                        Drop
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : (
        <div className="comments-panel">
          <div className="new-comment-bar">
            <input
              aria-label="New comment on current slide"
              placeholder="Add comment on this slide…"
              value={newCommentDraft}
              onChange={(e) => setNewCommentDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newCommentDraft.trim()) {
                  e.preventDefault();
                  onAddComment(newCommentDraft.trim());
                  setNewCommentDraft("");
                }
              }}
            />
            <button
              type="button"
              disabled={!newCommentDraft.trim() || busy}
              onClick={() => {
                onAddComment(newCommentDraft.trim());
                setNewCommentDraft("");
              }}
            >
              Add
            </button>
          </div>

          {openComments.length === 0 && resolvedComments.length === 0 ? (
            <p className="quiet sidebar-empty">
              No comments on this presentation yet. Add one above or ask the agent to leave a comment.
            </p>
          ) : (
            <ul className="change-list">
              {openComments.map((thread) => {
                const draft = replyDrafts[thread.commentId] ?? "";
                return (
                  <li key={thread.commentId} data-comment-id={thread.commentId} className="change-card comment-card">
                    <div className="card-top">
                      <strong>{thread.author}</strong>
                    </div>
                    {thread.quotedText && <div className="card-detail quiet">“{thread.quotedText}”</div>}
                    <div className="card-title">{thread.content}</div>
                    {thread.replies.length > 0 && (
                      <ul className="reply-list">
                        {thread.replies.map((r) => (
                          <li key={r.replyId}>
                            <strong>{r.author}:</strong> {r.content}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="reply-row" onClick={(e) => e.stopPropagation()}>
                      <input
                        aria-label={`Reply to ${thread.author}`}
                        placeholder="Reply…"
                        value={draft}
                        onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [thread.commentId]: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && draft.trim()) {
                            e.preventDefault();
                            onReplyComment(thread.commentId, draft.trim());
                            setReplyDrafts((prev) => ({ ...prev, [thread.commentId]: "" }));
                          }
                        }}
                      />
                      <button
                        type="button"
                        disabled={!draft.trim() || busy}
                        onClick={() => {
                          onReplyComment(thread.commentId, draft.trim());
                          setReplyDrafts((prev) => ({ ...prev, [thread.commentId]: "" }));
                        }}
                      >
                        Reply
                      </button>
                      <button type="button" disabled={busy} onClick={() => onResolveComment(thread.commentId, true)}>
                        Resolve
                      </button>
                    </div>
                  </li>
                );
              })}

              {resolvedComments.length > 0 && (
                <li>
                  <button type="button" className="resolved-toggle" onClick={() => setShowResolved((v) => !v)}>
                    {showResolved ? "Hide" : "Show"} {resolvedComments.length} resolved comment
                    {resolvedComments.length === 1 ? "" : "s"}
                  </button>
                </li>
              )}

              {showResolved &&
                resolvedComments.map((thread) => (
                  <li key={thread.commentId} data-comment-id={thread.commentId} className="change-card comment-card resolved">
                    <div className="card-top">
                      <span className="quiet">{thread.author} · Resolved</span>
                    </div>
                    <div className="card-title quiet">{thread.content}</div>
                    <div className="card-actions row">
                      <button type="button" disabled={busy} onClick={() => onResolveComment(thread.commentId, false)}>
                        Reopen
                      </button>
                    </div>
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}
    </aside>
  );
}

import React, { useMemo, useRef, useState } from "react";
import {
  Bold,
  Code,
  ChevronDown,
  Image as ImageIcon,
  Italic,
  Megaphone,
  MessageSquare,
  Pencil,
  Repeat2,
  Search,
  Send,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { t, type Lang } from "../../utils/i18n";

export interface ThreadPostItem {
  id: string;
  group_id: string;
  kind: "post" | "bildiri" | "comment";
  author_id: string;
  author_name: string;
  author_role: string;
  title?: string | null;
  content: string;
  image_url?: string | null;
  pinned?: boolean;
  timestamp: string;
  reply_to?: string | null;
  liked_by: string[];
  disliked_by: string[];
  edited_at?: string | null;
  quoted_item_id?: string | null;
}

export interface CommentThreadFeedProps {
  lang?: Lang;
  heading?: string;
  subtitleExtra?: string;
  items: ThreadPostItem[];
  allComments: ThreadPostItem[];
  groupNames?: Record<string, string>;
  showGroupBadge?: boolean;
  groupsForComposer?: { id: string; name: string }[];
  selectedComposerGroupId?: string;
  onSelectComposerGroup?: (groupId: string) => void;
  onOpenGroupModal?: () => void;
  currentUserId?: string;
  currentUserName: string;
  currentUserAvatar?: string;
  canComment: boolean;
  isPrivileged: boolean;
  postKind: "post" | "bildiri";
  postTitle: string;
  postContent: string;
  postImageUrl: string;
  quotedPost?: ThreadPostItem | null;
  onQuotePost?: (item: ThreadPostItem | null) => void;
  onEditPost?: (itemId: string, content: string) => Promise<void>;
  typingUsers?: string[];
  onComposerTyping?: () => void;
  onChangeKind: (kind: "post" | "bildiri") => void;
  onChangeTitle: (val: string) => void;
  onChangeContent: (val: string) => void;
  onChangeImageUrl: (val: string) => void;
  onPickImageFile: (file: File | undefined) => void;
  onPublish: () => void;
  onAddComment: (parentId: string, groupId: string, text: string) => Promise<void>;
  onReact: (itemId: string, reaction: "like" | "dislike") => void;
  onDelete: (itemId: string) => void;
  onOpenProfile: (nodeId: string) => void;
  renderAvatar: (nodeId: string, authorName: string, anchorKey: string) => React.ReactNode;
  formatTime: (iso: string) => string;
}

type SortMode = "newest" | "oldest" | "top";
type FilterMode = "all" | "bildiri" | "unanswered";

const INLINE_PATTERN =
  /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|#[A-Za-z0-9_çğıöşüÇĞİÖŞÜ-]+|@[A-Za-z0-9._-]+|https?:\/\/[^\s]+)/g;

function renderRichText(text: string, onHashtagClick?: (tag: string) => void): React.ReactNode {
  return text.split(INLINE_PATTERN).map((part, idx) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={idx} className="ct-strong">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code key={idx} className="ct-code">{part.slice(1, -1)}</code>;
    }
    if (part.startsWith("#") && part.length > 1) {
      return (
        <button
          key={idx}
          type="button"
          className="ct-hashtag"
          onClick={() => onHashtagClick?.(part)}
        >
          {part}
        </button>
      );
    }
    if (part.startsWith("@")) {
      return <span key={idx} className="ct-mention">{part}</span>;
    }
    if (/^https?:\/\//.test(part)) {
      return (
        <a key={idx} href={part} target="_blank" rel="noreferrer" className="ct-link">
          {part}
        </a>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function CommentThreadFeed(props: CommentThreadFeedProps) {
  const lang: Lang = props.lang ?? "tr";
  const tr = (k: Parameters<typeof t>[1]) => t(lang, k);
  const [sort, setSort] = useState<SortMode>("newest");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const itemsById = useMemo(() => {
    const map = new Map<string, ThreadPostItem>();
    for (const it of props.items) map.set(it.id, it);
    return map;
  }, [props.items]);

  const commentsByParent = useMemo(() => {
    const map = new Map<string, ThreadPostItem[]>();
    for (const c of props.allComments) {
      if (!c.reply_to) continue;
      const list = map.get(c.reply_to) ?? [];
      list.push(c);
      map.set(c.reply_to, list);
    }
    for (const [k, list] of map.entries()) {
      list.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      map.set(k, list);
    }
    return map;
  }, [props.allComments]);

  const participants = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const it of [...props.items, ...props.allComments]) {
      if (!map.has(it.author_id)) {
        map.set(it.author_id, { id: it.author_id, name: it.author_name });
      }
    }
    return [...map.values()];
  }, [props.items, props.allComments]);

  const filterCounts = useMemo(
    () => ({
      all: props.items.length,
      bildiri: props.items.filter((i) => i.kind === "bildiri").length,
      unanswered: props.items.filter((i) => (commentsByParent.get(i.id)?.length ?? 0) === 0).length,
    }),
    [props.items, commentsByParent],
  );

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = props.items.filter((it) => {
      if (filter === "bildiri" && it.kind !== "bildiri") return false;
      if (filter === "unanswered" && (commentsByParent.get(it.id)?.length ?? 0) !== 0) return false;
      if (q) {
        const hay = `${it.author_name} ${it.title ?? ""} ${it.content}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const t = (it: ThreadPostItem) => new Date(it.timestamp).getTime();
    const score = (it: ThreadPostItem) =>
      it.liked_by.length - it.disliked_by.length + (commentsByParent.get(it.id)?.length ?? 0);

    return [...filtered].sort((a, b) => {
      if (sort === "top") return score(b) - score(a) || t(b) - t(a);
      if (sort === "oldest") return t(a) - t(b);
      return t(b) - t(a);
    });
  }, [props.items, filter, sort, searchQuery, commentsByParent]);

  const applyFormat = (marker: string) => {
    const el = composerRef.current;
    const val = props.postContent;
    const start = el?.selectionStart ?? val.length;
    const end = el?.selectionEnd ?? val.length;
    const selected = val.slice(start, end) || "metin";
    const next = `${val.slice(0, start)}${marker}${selected}${marker}${val.slice(end)}`;
    props.onChangeContent(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + marker.length, start + marker.length + selected.length);
    });
  };

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submitReply = async (parentId: string, groupId: string) => {
    const trimmed = replyDraft.trim();
    if (!trimmed) return;
    await props.onAddComment(parentId, groupId, trimmed);
    setReplyDraft("");
    setReplyingTo(null);
  };

  return (
    <div className="ct-wrap">
      <div className="ct-container">
        {/* Üst Başlık: Katılımcı yığını + Sıralama anahtarı */}
        <div className="ct-header">
          <div className="ct-header-left">
            {participants.length > 0 && (
              <div className="ct-stack">
                {participants.slice(0, 3).map((p) => (
                  <span key={p.id} className="ct-stack-av" title={p.name}>
                    {p.name.slice(0, 1).toUpperCase()}
                  </span>
                ))}
                {participants.length > 3 && (
                  <span className="ct-stack-more">+{participants.length - 3}</span>
                )}
              </div>
            )}
            <div>
              <h3 className="ct-title">{props.heading || tr("all_groups_heading")}</h3>
              <p className="ct-subtitle">
                {props.subtitleExtra ? `${props.subtitleExtra} · ` : ""}
                {props.items.length} {tr("tweets_word")} · {props.allComments.length} {tr("replies_word")} · {participants.length} {tr("participants_word")}
              </p>
            </div>
          </div>

          <div className="ct-sort-group" role="radiogroup" aria-label="Sort">
            {(
              [
                ["newest", tr("sort_newest")],
                ["oldest", tr("sort_oldest")],
                ["top", tr("sort_top")],
              ] as [SortMode, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`ct-sort-btn ${sort === id ? "active" : ""}`}
                onClick={() => setSort(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Filtre Butonları & Arama / #Hashtag Çubuğu */}
        <div className="ct-filter-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {(
              [
                ["all", tr("filter_all"), filterCounts.all],
                ["bildiri", tr("filter_bildiri"), filterCounts.bildiri],
                ["unanswered", tr("filter_unanswered"), filterCounts.unanswered],
              ] as [FilterMode, string, number][]
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                className={`ct-filter-pill ${filter === id ? "active" : ""}`}
                onClick={() => setFilter(id)}
              >
                {label} <span className="ct-filter-count">{count}</span>
              </button>
            ))}
          </div>

          <div className="ct-search-box">
            <Search size={13} color="#71717a" />
            <input
              className="ct-search-input"
              placeholder={tr("search_placeholder")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button type="button" className="x-action-btn" onClick={() => setSearchQuery("")}>
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        {/* Zengin Metin Composer */}
        {props.groupsForComposer && props.groupsForComposer.length === 0 ? (
          <div className="ct-empty">
            <MessageSquare size={22} />
            <strong>{tr("no_group_title")}</strong>
            <span>{tr("no_group_desc")}</span>
            {props.onOpenGroupModal && (
              <button className="btn-primary" style={{ marginTop: 6 }} onClick={props.onOpenGroupModal}>
                {tr("create_or_join_group")}
              </button>
            )}
          </div>
        ) : (
        <div className="ct-composer-card">
          <div className="ct-kind-row">
            <button
              type="button"
              className={`ct-kind-btn ${props.postKind === "post" ? "active" : ""}`}
              onClick={() => props.onChangeKind("post")}
            >
              <MessageSquare size={13} /> {tr("kind_tweet")}
            </button>
            <button
              type="button"
              className={`ct-kind-btn bildiri ${props.postKind === "bildiri" ? "active" : ""}`}
              onClick={() => props.onChangeKind("bildiri")}
            >
              <Megaphone size={13} /> {tr("kind_bildiri")}
            </button>
            {props.groupsForComposer && props.groupsForComposer.length > 0 && props.onSelectComposerGroup && (
              <select
                className="input-dark"
                style={{ width: "auto", maxWidth: 190 }}
                value={props.selectedComposerGroupId || ""}
                onChange={(e) => props.onSelectComposerGroup?.(e.target.value)}
              >
                {props.groupsForComposer.map((g) => (
                  <option key={g.id} value={g.id}>
                    # {g.name}
                  </option>
                ))}
              </select>
            )}
            {props.postKind === "bildiri" && (
              <input
                className="input-dark"
                placeholder={tr("bildiri_title_placeholder")}
                value={props.postTitle}
                onChange={(e) => props.onChangeTitle(e.target.value)}
              />
            )}
          </div>

          {props.quotedPost && (
            <div className="ct-quote-preview">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 11.5, color: "#a1a1aa" }}>
                  <Repeat2 size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
                  {tr("quoting_label")}: <strong>@{props.quotedPost.author_name}</strong>
                </span>
                <button type="button" className="x-action-btn" onClick={() => props.onQuotePost?.(null)}>
                  <X size={12} />
                </button>
              </div>
              <div style={{ fontSize: 12.5, color: "#d4d4d8", marginTop: 4 }}>
                {props.quotedPost.content.slice(0, 140)}
              </div>
            </div>
          )}

          <textarea
            ref={composerRef}
            className="ct-textarea"
            rows={2}
            placeholder={
              props.postKind === "bildiri"
                ? tr("composer_placeholder_bildiri")
                : tr("composer_placeholder_tweet")
            }
            value={props.postContent}
            onChange={(e) => {
              props.onChangeContent(e.target.value);
              props.onComposerTyping?.();
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                props.onPublish();
              }
            }}
          />

          <div className="ct-media-row">
            <ImageIcon size={14} color="#71717a" />
            <input
              className="input-dark"
              placeholder={tr("media_url_placeholder")}
              value={props.postImageUrl}
              onChange={(e) => props.onChangeImageUrl(e.target.value)}
            />
            <input
              type="file"
              accept="image/*,.gif"
              onChange={(e) => props.onPickImageFile(e.target.files?.[0])}
              className="ct-file-input"
            />
          </div>

          <div className="ct-toolbar">
            <div className="ct-fmt-group">
              <button type="button" className="ct-fmt-btn" title={tr("bold")} onClick={() => applyFormat("**")}>
                <Bold size={14} />
              </button>
              <button type="button" className="ct-fmt-btn" title={tr("italic")} onClick={() => applyFormat("*")}>
                <Italic size={14} />
              </button>
              <button type="button" className="ct-fmt-btn" title={tr("code")} onClick={() => applyFormat("`")}>
                <Code size={14} />
              </button>
              <span className="ct-hint">{tr("ctrl_enter_hint")}</span>
            </div>
            <div className="ct-fmt-group">
              {props.postContent.length > 0 && (
                <span className="ct-char-count">{props.postContent.length}</span>
              )}
              <button
                type="button"
                className="ct-submit-btn"
                disabled={!props.postContent.trim() && !props.postImageUrl.trim()}
                onClick={props.onPublish}
              >
                <Send size={13} /> {props.postKind === "bildiri" ? tr("publish_bildiri") : tr("publish_tweet")}
              </button>
            </div>
          </div>
        </div>
        )}

        {props.typingUsers && props.typingUsers.length > 0 && (
          <div className="ct-typing-bar">
            {props.typingUsers.join(", ")} {tr("typing_suffix")}
          </div>
        )}

        {/* Gönderi Listesi */}
        {visibleItems.length === 0 ? (
          <div className="ct-empty">
            <MessageSquare size={22} />
            <strong>{tr("empty_filter_title")}</strong>
            <span>{tr("empty_filter_desc")}</span>
          </div>
        ) : (
          <ul className="ct-list">
            {visibleItems.map((item) => {
              const replies = commentsByParent.get(item.id) ?? [];
              const isCollapsed = collapsed.has(item.id);
              const liked = props.currentUserId ? item.liked_by.includes(props.currentUserId) : false;
              const disliked = props.currentUserId ? item.disliked_by.includes(props.currentUserId) : false;
              const isReplying = replyingTo === item.id;

              return (
                <li
                  key={item.id}
                  className={`ct-node ${item.kind === "bildiri" ? "bildiri" : ""}`}
                >
                  <div className="ct-node-row">
                    {props.renderAvatar(item.author_id, item.author_name, `ct-${item.id}`)}

                    <div className="ct-node-body">
                      <div className="ct-meta">
                        <span
                          className="ct-author"
                          onClick={() => props.onOpenProfile(item.author_id)}
                        >
                          {item.author_name}
                        </span>
                        <span className={`role-tag ${item.author_role}`}>{item.author_role}</span>
                        {props.showGroupBadge && item.group_id && props.groupNames?.[item.group_id] && (
                          <span className="pin-badge">#{props.groupNames[item.group_id]}</span>
                        )}
                        {item.kind === "bildiri" && <span className="bildiri-tag">{tr("bildiri_tag")}</span>}
                        <span className="ct-time">{props.formatTime(item.timestamp)}</span>
                        {item.edited_at && <span className="ct-time">{tr("edited_badge")}</span>}
                      </div>

                      {item.title && <div className="ct-post-title">{item.title}</div>}

                      {editingId === item.id ? (
                        <div className="ct-reply-inner" style={{ marginTop: 6 }}>
                          <textarea
                            autoFocus
                            rows={2}
                            className="ct-textarea compact"
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                          />
                          <div className="ct-reply-actions">
                            <button
                              type="button"
                              className="ct-action-link"
                              onClick={() => {
                                setEditingId(null);
                                setEditDraft("");
                              }}
                            >
                              <X size={12} /> {tr("cancel")}
                            </button>
                            <button
                              type="button"
                              className="ct-submit-btn"
                              disabled={!editDraft.trim()}
                              onClick={async () => {
                                if (!props.onEditPost) return;
                                await props.onEditPost(item.id, editDraft);
                                setEditingId(null);
                                setEditDraft("");
                              }}
                            >
                              {tr("save")}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="ct-text">{renderRichText(item.content, (tag) => setSearchQuery(tag))}</div>
                      )}

                      {item.quoted_item_id && itemsById.get(item.quoted_item_id) && (
                        <div className="ct-quoted-card">
                          <div className="ct-meta" style={{ marginBottom: 4 }}>
                            <strong style={{ fontSize: 12 }}>
                              @{itemsById.get(item.quoted_item_id)!.author_name}
                            </strong>
                            <span className="ct-time">
                              {props.formatTime(itemsById.get(item.quoted_item_id)!.timestamp)}
                            </span>
                          </div>
                          <div style={{ fontSize: 12.5, color: "#d4d4d8" }}>
                            {renderRichText(itemsById.get(item.quoted_item_id)!.content, (tag) => setSearchQuery(tag))}
                          </div>
                        </div>
                      )}

                      {item.image_url && (
                        <img src={item.image_url} alt="Post medyası" className="post-media-img" />
                      )}

                      <div className="ct-actions">
                        <button
                          type="button"
                          className={`ct-action-pill ${liked ? "liked" : ""}`}
                          onClick={() => props.onReact(item.id, "like")}
                        >
                          <ThumbsUp size={13} />
                          <span>{item.liked_by.length > 0 ? item.liked_by.length : tr("like")}</span>
                        </button>
                        <button
                          type="button"
                          className={`ct-action-pill ${disliked ? "disliked" : ""}`}
                          onClick={() => props.onReact(item.id, "dislike")}
                        >
                          <ThumbsDown size={13} />
                          <span>{item.disliked_by.length > 0 ? item.disliked_by.length : tr("dislike")}</span>
                        </button>

                        <button
                          type="button"
                          className="ct-action-link"
                          onClick={() => {
                            if (isReplying) {
                              setReplyingTo(null);
                              setReplyDraft("");
                            } else {
                              setReplyingTo(item.id);
                              setReplyDraft("");
                            }
                          }}
                        >
                          <MessageSquare size={13} /> {tr("reply")}
                        </button>

                        {props.onQuotePost && (
                          <button
                            type="button"
                            className="ct-action-link"
                            onClick={() => {
                              props.onQuotePost?.(item);
                              composerRef.current?.focus();
                            }}
                          >
                            <Repeat2 size={13} /> {tr("quote")}
                          </button>
                        )}

                        {props.onEditPost && props.currentUserId && item.author_id === props.currentUserId && (
                          <button
                            type="button"
                            className="ct-action-link"
                            onClick={() => {
                              setEditingId(item.id);
                              setEditDraft(item.content);
                            }}
                          >
                            <Pencil size={12} /> {tr("edit")}
                          </button>
                        )}

                        {(props.isPrivileged || (props.currentUserId && item.author_id === props.currentUserId)) && (
                          <button
                            type="button"
                            className="ct-action-link danger"
                            onClick={() => props.onDelete(item.id)}
                          >
                            <Trash2 size={13} /> {tr("delete")}
                          </button>
                        )}

                        {replies.length > 0 && (
                          <button
                            type="button"
                            className="ct-action-link"
                            onClick={() => toggleCollapse(item.id)}
                          >
                            <ChevronDown
                              size={13}
                              style={{
                                transform: isCollapsed ? "rotate(-90deg)" : "rotate(0deg)",
                                transition: "transform 0.16s ease",
                              }}
                            />
                            {isCollapsed ? `${replies.length} ${tr("show_replies")}` : `${replies.length} ${tr("hide_replies")}`}
                          </button>
                        )}
                      </div>

                      {isReplying && (
                        <div className="ct-reply-box">
                          {props.canComment ? (
                            <div className="ct-reply-inner">
                              <textarea
                                autoFocus
                                rows={2}
                                className="ct-textarea compact"
                                placeholder={lang === "en" ? `${tr("reply_placeholder")} ${item.author_name}...` : `${item.author_name} ${tr("reply_placeholder")}`}
                                value={replyDraft}
                                onChange={(e) => setReplyDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                    e.preventDefault();
                                    submitReply(item.id, item.group_id);
                                  }
                                  if (e.key === "Escape") {
                                    setReplyingTo(null);
                                    setReplyDraft("");
                                  }
                                }}
                              />
                              <div className="ct-reply-actions">
                                <button
                                  type="button"
                                  className="ct-action-link"
                                  onClick={() => {
                                    setReplyingTo(null);
                                    setReplyDraft("");
                                  }}
                                >
                                  <X size={12} /> {tr("cancel")}
                                </button>
                                <button
                                  type="button"
                                  className="ct-submit-btn"
                                  disabled={!replyDraft.trim()}
                                  onClick={() => submitReply(item.id, item.group_id)}
                                >
                                  <Send size={12} /> {tr("reply")}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="ct-hint">
                              {tr("comment_restricted")}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {replies.length > 0 && !isCollapsed && (
                    <div className="ct-replies-branch">
                      {replies.map((r) => (
                        <div key={r.id} className="ct-reply-node">
                          <div className="ct-meta">
                            <span
                              className="ct-author"
                              onClick={() => props.onOpenProfile(r.author_id)}
                            >
                              @{r.author_name}
                            </span>
                            <span className={`role-tag ${r.author_role}`}>{r.author_role}</span>
                            <span className="ct-time">{props.formatTime(r.timestamp)}</span>
                          </div>
                          <div className="ct-text">{renderRichText(r.content)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

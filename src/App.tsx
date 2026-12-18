import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ShieldCheck,
  Plus,
  KeyRound,
  Copy,
  RefreshCw,
  Send,
  MessageSquareReply,
  Users,
  FolderLock,
  Eye,
  EyeOff,
  X,
  Bell,
  Video,
  MessageSquare,
  UserPlus,
  UserCheck,
  LayoutDashboard,
  UserCog,
  Compass,
  Megaphone,
  Trash2,
  ThumbsUp,
  ThumbsDown,
  Pencil,
  ArrowLeft,
  Download,
  Mail,
  Sparkles,
  Image as ImageIcon,
  Pin,
  Smartphone,
  Home,
  Settings,
  User,
} from "lucide-react";
import "./App.css";

interface PeerInfo {
  node_id: string;
  addr_json: string;
  nickname: string;
  last_seen: string;
}

interface Group {
  id: string;
  name: string;
  key_hex: string;
  peers: PeerInfo[];
  created_at: string;
}

interface ChatMessage {
  id: string;
  group_id: string;
  sender_id: string;
  sender_name: string;
  content: string;
  timestamp: string;
  reply_to?: string | null;
  is_mine: boolean;
}

interface VideoManifest {
  media_id: string;
  file_name: string;
  total_bytes: number;
  chunk_count: number;
  chunk_size: number;
  downloaded_chunks: number[];
  local_path?: string | null;
}

interface FeedItem {
  id: string;
  kind: "video" | "post" | "bildiri" | "comment";
  author_id: string;
  author_name: string;
  author_role: string;
  title?: string | null;
  content: string;
  video_url?: string | null;
  image_url?: string | null;
  pinned?: boolean;
  highlight_start?: number | null;
  highlight_end?: number | null;
  video_manifest?: VideoManifest | null;
  timestamp: string;
  reply_to?: string | null;
  liked_by: string[];
  disliked_by: string[];
}

interface DirectMessage {
  id: string;
  peer_id: string;
  sender_id: string;
  sender_name: string;
  content: string;
  timestamp: string;
  is_mine: boolean;
  attachment?: VideoManifest | null;
}

interface NetworkUser {
  node_id: string;
  nickname: string;
  handle: string;
  role: "admin" | "authorized" | "member";
  permissions: string[];
  followers: string[];
  following: string[];
  bio: string;
  avatar_url: string;
  banner_url: string;
  granted_by?: string | null;
  updated_at: string;
}

interface NotificationItem {
  id: string;
  actor_id: string;
  actor_name: string;
  kind: string;
  summary: string;
  target_id?: string | null;
  timestamp: string;
  read: boolean;
}

interface AuditEntry {
  id: string;
  actor_id: string;
  actor_name: string;
  action: string;
  details: string;
  timestamp: string;
}

interface DashboardStats {
  total_posts: number;
  total_videos: number;
  total_bildiri: number;
  total_users: number;
  total_groups: number;
  total_audit_events: number;
  unread_notifications: number;
}

interface AppStatus {
  node_id: string;
  nickname: string;
  role: string;
  personal_key_hex: string;
  depo_path: string;
}

const ALL_PERMISSIONS = [
  { id: "post", label: "Post" },
  { id: "video", label: "Video" },
  { id: "bildiri", label: "Bildiri" },
  { id: "comment", label: "Yorum" },
  { id: "react", label: "Beğeni/Dislike" },
  { id: "moderate", label: "Moderasyon" },
  { id: "view_dashboard", label: "Dashboard" },
  { id: "manage_roles", label: "Yetki Ver" },
];

type MainView = "feed" | "group" | "dashboard" | "admin" | "profile" | "dm";
type FeedTab = "videos" | "posts" | "follows";

export default function App() {
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [online, setOnline] = useState(false);
  const [mainView, setMainView] = useState<MainView>("feed");
  const [feedTab, setFeedTab] = useState<FeedTab>("posts");

  // Groups & Group Chat
  const [groups, setGroups] = useState<Group[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const activeGroupIdRef = useRef<string | null>(null);
  activeGroupIdRef.current = activeGroupId;
  const [groupMessages, setGroupMessages] = useState<ChatMessage[]>([]);
  const [groupComposer, setGroupComposer] = useState("");
  const [groupReplyTo, setGroupReplyTo] = useState<ChatMessage | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [showPersonalKey, setShowPersonalKey] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [groupKeyOpen, setGroupKeyOpen] = useState(false);
  const [railTooltip, setRailTooltip] = useState<{ label: string; top: number; left: number } | null>(null);

  const showRailTip = (e: React.MouseEvent<HTMLElement>, label: string) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setRailTooltip({ label, top: rect.top + rect.height / 2, left: rect.right + 10 });
  };

  const hideRailTip = () => setRailTooltip(null);

  // Social Feed & Comments
  const [feedItems, setFeedItems] = useState<FeedItem[]>([]);
  const [users, setUsers] = useState<NetworkUser[]>([]);
  const [postKind, setPostKind] = useState<"post" | "bildiri">("post");
  const [postTitle, setPostTitle] = useState("");
  const [postContent, setPostContent] = useState("");
  const [postImageUrl, setPostImageUrl] = useState("");
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});

  // Video Composer (10s highlight + 100MB chunking)
  const [videoTitle, setVideoTitle] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [localVideoPath, setLocalVideoPath] = useState("");
  const [highlightStart, setHighlightStart] = useState("0");
  const [videoDesc, setVideoDesc] = useState("");

  // DM State
  const [dmPeerId, setDmPeerId] = useState<string | null>(null);
  const dmPeerIdRef = useRef<string | null>(null);
  dmPeerIdRef.current = dmPeerId;
  const [dmMessages, setDmMessages] = useState<DirectMessage[]>([]);
  const [dmComposer, setDmComposer] = useState("");
  const [dmVideoPath, setDmVideoPath] = useState("");

  // Profile View & Hover Card
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const hoverTimeoutRef = useRef<number | null>(null);

  // Profile Customization Modal
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [editNickname, setEditNickname] = useState("");
  const [editHandle, setEditHandle] = useState("");
  const [editBio, setEditBio] = useState("");
  const [editAvatar, setEditAvatar] = useState("");
  const [editBanner, setEditBanner] = useState("");

  // Static Bell & Notifications
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [bellOpen, setBellOpen] = useState(false);

  // Admin & Dashboard
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);

  // 2-Device Pairing Modal
  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [deviceTab, setDeviceTab] = useState<"export" | "import">("export");
  const [pairingCodeOut, setPairingCodeOut] = useState("");
  const [pairingCodeIn, setPairingCodeIn] = useState("");

  // Group Modal & Toast
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<"create" | "join">("create");
  const [newGroupName, setNewGroupName] = useState("");
  const [ticketInput, setTicketInput] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const activeGroup = groups.find((g) => g.id === activeGroupId) ?? null;
  const isAdmin = status?.role === "admin";
  const isPrivileged = status?.role === "admin" || status?.role === "authorized";
  const unreadCount = notifications.filter((n) => !n.read).length;
  const me = users.find((u) => u.node_id === status?.node_id);
  const canComment =
    isPrivileged || (me?.permissions.includes("comment") ?? false) || (me?.permissions.includes("verified") ?? false);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const loadAllSocial = async () => {
    try {
      const [f, u, n] = await Promise.all([
        invoke<FeedItem[]>("get_feed", { kind: "all" }),
        invoke<NetworkUser[]>("list_users"),
        invoke<NotificationItem[]>("get_notifications"),
      ]);
      setFeedItems(f);
      setUsers(u);
      setNotifications(n);
    } catch {
      // ignore initial load error
    }
  };

  const loadPrivilegedData = async () => {
    if (!isPrivileged) return;
    try {
      const [st, logs] = await Promise.all([
        invoke<DashboardStats>("get_dashboard_stats"),
        invoke<AuditEntry[]>("get_audit_logs"),
      ]);
      setStats(st);
      setAuditLogs(logs);
    } catch {
      // ignore
    }
  };

  const refreshGroups = async (selectId?: string) => {
    const list = await invoke<Group[]>("list_groups");
    setGroups(list);
    if (selectId) setActiveGroupId(selectId);
  };

  useEffect(() => {
    (async () => {
      try {
        const st = await invoke<AppStatus>("get_status");
        setStatus(st);
        await Promise.all([refreshGroups(), loadAllSocial()]);
      } catch (e) {
        notify(`Başlatma hatası: ${String(e)}`);
      }
    })();

    const u1 = listen<boolean>("network-online", () => {
      setOnline(true);
      invoke<AppStatus>("get_status").then(setStatus).catch(() => {});
      loadAllSocial();
    });
    const u2 = listen<ChatMessage>("new-message", (ev) => {
      const msg = ev.payload;
      setGroupMessages((prev) => {
        if (prev.some((m) => m.id === msg.id) || msg.group_id !== activeGroupIdRef.current) return prev;
        return [...prev, msg];
      });
    });
    const u3 = listen<FeedItem>("feed-updated", () => loadAllSocial());
    const u4 = listen<NotificationItem>("new-notification", (ev) => {
      setNotifications((prev) => [ev.payload, ...prev]);
    });
    const u5 = listen("users-updated", () => loadAllSocial());
    const u6 = listen("groups-updated", () => refreshGroups());
    const u7 = listen<DirectMessage>("new-dm", (ev) => {
      const dm = ev.payload;
      if (dm.peer_id === dmPeerIdRef.current) {
        setDmMessages((prev) => (prev.some((m) => m.id === dm.id) ? prev : [...prev, dm]));
      }
    });

    return () => {
      u1.then((f) => f());
      u2.then((f) => f());
      u3.then((f) => f());
      u4.then((f) => f());
      u5.then((f) => f());
      u6.then((f) => f());
      u7.then((f) => f());
    };
  }, []);

  useEffect(() => {
    if (activeGroupId) {
      invoke<ChatMessage[]>("get_messages", { groupId: activeGroupId }).then(setGroupMessages);
      setGroupReplyTo(null);
    }
  }, [activeGroupId]);

  useEffect(() => {
    if (dmPeerId) {
      invoke<DirectMessage[]>("get_dms", { peerId: dmPeerId }).then(setDmMessages);
    }
  }, [dmPeerId]);

  useEffect(() => {
    if (mainView === "dashboard" || mainView === "admin") {
      loadPrivilegedData();
      loadAllSocial();
    }
  }, [mainView, status?.role]);

  const openCustomizeModal = () => {
    setEditNickname(me?.nickname ?? status?.nickname ?? "");
    setEditHandle(me?.handle ?? "");
    setEditBio(me?.bio ?? "");
    setEditAvatar(me?.avatar_url ?? "");
    setEditBanner(me?.banner_url ?? "");
    setProfileModalOpen(true);
  };

  const handleSaveProfile = async () => {
    try {
      const updated = await invoke<NetworkUser>("update_profile", {
        nickname: editNickname,
        handle: editHandle,
        bio: editBio,
        avatarUrl: editAvatar,
        bannerUrl: editBanner,
      });
      setStatus((s) => (s ? { ...s, nickname: updated.nickname } : s));
      setProfileModalOpen(false);
      await loadAllSocial();
      notify("Profil güncellendi ve P2P eşlere yayınlandı!");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleImageFile = (file: File | undefined, setter: (val: string) => void) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setter(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handlePublishPost = async () => {
    if (!postContent.trim()) return;
    try {
      await invoke<FeedItem>("publish_feed_item", {
        kind: postKind,
        title: postKind === "bildiri" ? postTitle || "Resmi Bildiri" : null,
        content: postContent,
        videoUrl: null,
        imageUrl: postImageUrl || null,
        localVideoPath: null,
        highlightStart: null,
        highlightEnd: null,
        replyTo: null,
      });
      setPostTitle("");
      setPostContent("");
      setPostImageUrl("");
      await loadAllSocial();
      notify(postKind === "bildiri" ? "Bildiri yayınlandı" : "Post paylaşıldı");
    } catch (e) {
      notify(String(e));
    }
  };

  const handlePublishVideo = async () => {
    if (!videoUrl.trim() && !localVideoPath.trim() && !videoDesc.trim()) return;
    const startSec = Math.max(0, parseInt(highlightStart || "0", 10) || 0);
    const endSec = startSec + 10;
    try {
      await invoke<FeedItem>("publish_feed_item", {
        kind: "video",
        title: videoTitle || "Başlıksız Video",
        content: videoDesc,
        videoUrl: videoUrl || null,
        imageUrl: null,
        localVideoPath: localVideoPath || null,
        highlightStart: startSec,
        highlightEnd: endSec,
        replyTo: null,
      });
      setVideoTitle("");
      setVideoUrl("");
      setLocalVideoPath("");
      setHighlightStart("0");
      setVideoDesc("");
      await loadAllSocial();
      notify("Video (10 sn highlight & 100 MB parça sistemiyle) yayınlandı!");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleDownloadVideo = async (itemId: string) => {
    try {
      const updated = await invoke<FeedItem>("download_video_chunks", { itemId });
      setFeedItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      notify("Video 100 MB parçalar halinde depo/media/ içine indirildi!");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleAddComment = async (parentId: string) => {
    const text = (commentInputs[parentId] ?? "").trim();
    if (!text) return;
    try {
      await invoke<FeedItem>("publish_feed_item", {
        kind: "comment",
        title: null,
        content: text,
        videoUrl: null,
        imageUrl: null,
        localVideoPath: null,
        highlightStart: null,
        highlightEnd: null,
        replyTo: parentId,
      });
      setCommentInputs((prev) => ({ ...prev, [parentId]: "" }));
      await loadAllSocial();
    } catch (e) {
      notify(String(e));
    }
  };

  const handleTogglePin = async (itemId: string) => {
    try {
      const updated = await invoke<FeedItem>("toggle_pin_feed_item", { itemId });
      setFeedItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      notify(updated.pinned ? "Post sabitlendi (pinlendi)!" : "Sabitleme kaldırıldı");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleGenerateDeviceCode = async () => {
    try {
      const code = await invoke<string>("create_device_pairing_code");
      setPairingCodeOut(code);
      await navigator.clipboard.writeText(code);
      notify("2. cihaz anahtarlama kodu üretildi ve panoya kopyalandı!");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleLinkSecondDevice = async () => {
    try {
      const msg = await invoke<string>("link_second_device", { code: pairingCodeIn });
      setPairingCodeIn("");
      setDeviceModalOpen(false);
      notify(msg);
    } catch (e) {
      notify(String(e));
    }
  };

  const handleReact = async (itemId: string, reaction: "like" | "dislike") => {
    try {
      const updated = await invoke<FeedItem>("react_feed_item", { itemId, reaction });
      setFeedItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
    } catch (e) {
      notify(String(e));
    }
  };

  const handleDeleteFeed = async (itemId: string) => {
    try {
      await invoke<boolean>("delete_feed_item", { itemId });
      await loadAllSocial();
      await loadPrivilegedData();
      notify("İçerik kaldırıldı");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleToggleFollow = async (targetId: string) => {
    try {
      const nowFollowing = await invoke<boolean>("toggle_follow", { targetId });
      await loadAllSocial();
      notify(nowFollowing ? "Takip edildi — paylaşımları bildirim ziline düşecek" : "Takipten çıkıldı");
    } catch (e) {
      notify(String(e));
    }
  };

  const openDmWith = (peerId: string) => {
    setHoveredKey(null);
    setDmPeerId(peerId);
    setMainView("dm");
  };

  const handleSendDm = async () => {
    if (!dmPeerId || (!dmComposer.trim() && !dmVideoPath.trim())) return;
    try {
      const sent = await invoke<DirectMessage>("send_dm", {
        peerId: dmPeerId,
        content: dmComposer,
        localVideoPath: dmVideoPath || null,
      });
      setDmComposer("");
      setDmVideoPath("");
      const refreshed = await invoke<DirectMessage[]>("get_dms", { peerId: dmPeerId });
      setDmMessages(refreshed);
    } catch (e) {
      notify(String(e));
    }
  };

  const handleRotatePersonalKey = async () => {
    try {
      const nextKey = await invoke<string>("rotate_personal_key");
      setStatus((s) => (s ? { ...s, personal_key_hex: nextKey } : s));
      notify("Acil durum: Kişisel anahtarın yenilendi! Yeni düğüm kimliği için uygulamayı yeniden başlatabilirsin.");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleTriggerBotPost = async () => {
    try {
      await invoke("trigger_test_bot_post");
      await loadAllSocial();
      notify("Authorized @TestBot yeni bir gönderi paylaştı!");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleDownloadDmAttachment = async (peerId: string, msgId: string) => {
    try {
      const updated = await invoke<DirectMessage>("download_dm_attachment", { peerId, msgId });
      setDmMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      notify("100 MB parçalı video depo/media/ içine indirildi!");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleMarkNotificationsRead = async () => {
    await invoke("mark_notifications_read");
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const handleUpdateRole = async (targetId: string, role: string, permissions: string[]) => {
    try {
      await invoke("set_user_role", { targetId, role, permissions });
      await loadAllSocial();
      await loadPrivilegedData();
      notify("Yetkiler güncellendi");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleCreateGroup = async () => {
    try {
      const grp = await invoke<Group>("create_group", { name: newGroupName });
      setNewGroupName("");
      setModalOpen(false);
      await refreshGroups(grp.id);
      setMainView("group");
      notify(`"${grp.name}" grubu özel anahtarıyla kuruldu`);
    } catch (e) {
      notify(String(e));
    }
  };

  const handleJoinGroup = async () => {
    try {
      const grp = await invoke<Group>("join_group_with_ticket", { ticket: ticketInput });
      setTicketInput("");
      setModalOpen(false);
      await refreshGroups(grp.id);
      setMainView("group");
      notify(`"${grp.name}" grubuna katıldın`);
    } catch (e) {
      notify(`Katılım hatası: ${String(e)}`);
    }
  };

  const handleCopyInvite = async () => {
    if (!activeGroup) return;
    const ticket = await invoke<string>("get_invite_ticket", { groupId: activeGroup.id });
    await navigator.clipboard.writeText(ticket);
    notify("Davet bileti kopyalandı!");
  };

  const handleSendGroupMessage = async () => {
    if (!activeGroup || !groupComposer.trim()) return;
    const sent = await invoke<ChatMessage>("send_message", {
      groupId: activeGroup.id,
      content: groupComposer,
      replyTo: groupReplyTo ? groupReplyTo.id : null,
    });
    setGroupComposer("");
    setGroupReplyTo(null);
    setGroupMessages((prev) => [...prev, sent]);
  };

  const openUserProfile = (nodeId: string) => {
    setHoveredKey(null);
    setSelectedProfileId(nodeId);
    setMainView("profile");
  };

  const startHover = (key: string) => {
    if (hoverTimeoutRef.current) window.clearTimeout(hoverTimeoutRef.current);
    setHoveredKey(key);
  };

  const endHover = () => {
    hoverTimeoutRef.current = window.setTimeout(() => setHoveredKey(null), 180);
  };

  const getUserById = (nodeId: string, fallbackName?: string): NetworkUser => {
    return (
      users.find((u) => u.node_id === nodeId) ?? {
        node_id: nodeId,
        nickname: fallbackName || "Kullanıcı",
        handle: "",
        role: "member",
        permissions: [],
        followers: [],
        following: [],
        bio: "",
        avatar_url: "",
        banner_url: "",
        updated_at: "",
      }
    );
  };

  const formatTime = (iso: string) => {
    try {
      return new Date(iso).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
  };

  const formatMB = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

  const renderComments = (parentId: string) => {
    const comments = feedItems.filter((c) => c.kind === "comment" && c.reply_to === parentId).reverse();
    return (
      <div className="comment-thread">
        {comments.map((c) => (
          <div key={c.id} className="comment-item">
            <div className="x-post-meta" style={{ marginBottom: 2 }}>
              <strong style={{ fontSize: 12 }}>@{c.author_name}</strong>
              <span className={`role-tag ${c.author_role}`}>{c.author_role}</span>
              <span className="x-time">{formatTime(c.timestamp)}</span>
            </div>
            <div>{c.content}</div>
          </div>
        ))}
        {canComment ? (
          <div className="comment-form">
            <input
              className="input-dark"
              placeholder="Yorum yaz (Authorized / Onaylı)..."
              value={commentInputs[parentId] ?? ""}
              onChange={(e) => setCommentInputs((p) => ({ ...p, [parentId]: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleAddComment(parentId);
              }}
            />
            <button className="btn-secondary" onClick={() => handleAddComment(parentId)}>
              <Send size={12} />
            </button>
          </div>
        ) : (
          <div className="x-time">Yorum yapma yetkisi sadece Authorized / onaylanmış kullanıcılara açıktır.</div>
        )}
      </div>
    );
  };

  const renderAvatarWithHover = (nodeId: string, authorName: string, anchorKey: string) => {
    const user = getUserById(nodeId, authorName);
    const isMe = nodeId === status?.node_id;
    const following = me?.following.includes(nodeId) ?? false;

    return (
      <div
        className="avatar-hover-anchor"
        onMouseEnter={() => startHover(anchorKey)}
        onMouseLeave={endHover}
      >
        <div
          className={`x-avatar ${isMe ? "mine" : ""}`}
          style={{ cursor: "pointer" }}
          onClick={() => openUserProfile(nodeId)}
        >
          {user.avatar_url ? (
            <img src={user.avatar_url} alt={user.nickname} className="avatar-img" />
          ) : (
            user.nickname.slice(0, 1).toUpperCase()
          )}
        </div>

        {hoveredKey === anchorKey && (
          <div className="hover-profile-card" onClick={(e) => e.stopPropagation()}>
            {user.banner_url ? (
              <img src={user.banner_url} alt="banner" className="hover-banner" />
            ) : (
              <div className="hover-banner" />
            )}
            <div className="hover-body">
              <div className="hover-top-row">
                <div className="hover-avatar">
                  {user.avatar_url ? (
                    <img src={user.avatar_url} alt={user.nickname} className="avatar-img" />
                  ) : (
                    user.nickname.slice(0, 1).toUpperCase()
                  )}
                </div>
                <div className="btn-row">
                  {!isMe && (
                    <button
                      className="btn-secondary"
                      style={{ borderRadius: 999 }}
                      onClick={() => openDmWith(nodeId)}
                      title="Özel Mesaj (DM)"
                    >
                      <Mail size={14} />
                    </button>
                  )}
                  {!isMe ? (
                    <button
                      className={`hover-follow-pill ${following ? "following" : ""}`}
                      onClick={() => handleToggleFollow(nodeId)}
                    >
                      {following ? "Takiptesin" : "Takip Et"}
                    </button>
                  ) : (
                    <button className="hover-follow-pill" onClick={openCustomizeModal}>
                      Özelleştir
                    </button>
                  )}
                </div>
              </div>

              <div style={{ fontWeight: 800, fontSize: 15, color: "#f8fafc" }}>{user.nickname}</div>
              <div className="x-handle" style={{ marginBottom: 8 }}>@{user.handle || user.node_id.slice(0, 14)}</div>

              {user.bio ? (
                <div style={{ fontSize: 13, color: "#e2e8f0", marginBottom: 10, lineHeight: 1.4 }}>
                  {user.bio}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: "#64748b", marginBottom: 10 }}>Henüz bio eklenmemiş.</div>
              )}

              <div className="follow-stats">
                <span><strong>{user.following.length}</strong> Takip</span>
                <span><strong>{user.followers.length}</strong> Takipçi</span>
              </div>

              <button className="hover-summary-btn" onClick={() => openUserProfile(nodeId)}>
                Profili Gör
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const videos = feedItems.filter((i) => i.kind === "video");
  const postsAndBildiriler = [...feedItems.filter((i) => i.kind === "post" || i.kind === "bildiri")].sort(
    (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
  );
  const profileUser = selectedProfileId ? getUserById(selectedProfileId) : me ?? null;
  const profilePosts = profileUser
    ? [...feedItems.filter((i) => i.author_id === profileUser.node_id && (i.kind === "post" || i.kind === "bildiri"))].sort(
        (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
      )
    : [];
  const profileVideos = profileUser
    ? feedItems.filter((i) => i.author_id === profileUser.node_id && i.kind === "video")
    : [];
  const dmPeerUser = dmPeerId ? getUserById(dmPeerId) : null;

  return (
    <div className="app-shell">
      {/* 1. Minimal Sabit İkon Sidebar (DC tarzı: Profil avatarı, Akış, DM, Gruplar, Ayarlar) */}
      <aside className="dc-rail">
        <div
          className="rail-brand"
          style={{ position: "relative" }}
          onMouseEnter={(e) => showRailTip(e, `${status?.nickname ?? "Profil"} (${status?.role ?? "member"})`)}
          onMouseLeave={hideRailTip}
        >
          <button
            className="rail-avatar-btn"
            onClick={() => setProfileMenuOpen((v) => !v)}
            aria-label="Profil Menüsü"
          >
            {me?.avatar_url ? (
              <img src={me.avatar_url} alt={me.nickname} className="avatar-img" />
            ) : (
              (status?.nickname ?? "K").slice(0, 1).toUpperCase()
            )}
          </button>
          <span className={`rail-avatar-status ${online ? "online" : ""}`} />
        </div>

        <nav className="rail-nav">
          <button
            className="rail-group-btn"
            onClick={() => setMainView("feed")}
            onMouseEnter={(e) => showRailTip(e, "Ana Akış")}
            onMouseLeave={hideRailTip}
            aria-label="Ana Akış"
          >
            <Home size={20} strokeWidth={1.75} />
          </button>

          <button
            className="rail-group-btn"
            onClick={() => {
              if (!dmPeerId) {
                const firstPeer = users.find((u) => u.node_id !== status?.node_id);
                if (firstPeer) setDmPeerId(firstPeer.node_id);
              }
              setMainView("dm");
            }}
            onMouseEnter={(e) => showRailTip(e, "Özel Mesajlar (DM)")}
            onMouseLeave={hideRailTip}
            aria-label="Özel Mesajlar"
          >
            <Mail size={20} strokeWidth={1.75} />
          </button>

          {isPrivileged && (
            <button
              className="rail-group-btn"
              onClick={() => setMainView("dashboard")}
              onMouseEnter={(e) => showRailTip(e, "Dashboard")}
              onMouseLeave={hideRailTip}
              aria-label="Dashboard"
            >
              <LayoutDashboard size={20} strokeWidth={1.75} />
            </button>
          )}

          {isAdmin && (
            <button
              className="rail-group-btn"
              onClick={() => setMainView("admin")}
              onMouseEnter={(e) => showRailTip(e, "Admin Paneli")}
              onMouseLeave={hideRailTip}
              aria-label="Admin Paneli"
            >
              <UserCog size={20} strokeWidth={1.75} />
            </button>
          )}

          <div className="rail-divider" />

          {groups.map((g) => (
            <button
              key={g.id}
              className="rail-group-btn"
              onClick={() => {
                setActiveGroupId(g.id);
                setGroupKeyOpen(false);
                setMainView("group");
              }}
              onMouseEnter={(e) => showRailTip(e, `Grup: ${g.name}`)}
              onMouseLeave={hideRailTip}
              aria-label={g.name}
            >
              {g.name.slice(0, 2).toUpperCase()}
            </button>
          ))}

          <button
            className="rail-add-btn"
            onClick={() => setModalOpen(true)}
            onMouseEnter={(e) => showRailTip(e, "Grup Kur / Katıl")}
            onMouseLeave={hideRailTip}
            aria-label="Grup Kur veya Katıl"
          >
            <Plus size={19} strokeWidth={1.75} />
          </button>
        </nav>

        <div className="rail-bottom">
          <button
            className="rail-group-btn"
            onClick={openCustomizeModal}
            onMouseEnter={(e) => showRailTip(e, "Profil Ayarları")}
            onMouseLeave={hideRailTip}
            aria-label="Profil Ayarları"
          >
            <Settings size={20} strokeWidth={1.75} />
          </button>
        </div>

        {railTooltip && !profileMenuOpen && (
          <div
            className="rail-tooltip"
            style={{ top: railTooltip.top, left: railTooltip.left }}
          >
            {railTooltip.label}
          </div>
        )}
      </aside>

      {/* Profile Avatar'a Basınca Açılan Menü */}
      {profileMenuOpen && (
        <>
          <div className="ds-backdrop" onClick={() => setProfileMenuOpen(false)} />
          <div className="rail-profile-popover">
            <div className="sidebar-title-row">
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{status?.nickname}</div>
                <div className="x-time">{online ? "P2P Çevrimiçi" : "Bağlanıyor"}</div>
              </div>
              <span className={`role-tag ${status?.role ?? "member"}`}>{status?.role ?? "member"}</span>
            </div>

            <div className="follow-stats">
              <span><strong>{me?.followers.length ?? 0}</strong> Takipçi</span>
              <span><strong>{me?.following.length ?? 0}</strong> Takip</span>
            </div>

            <div className="ds-dropdown-sep" />

            <button
              className="ds-dropdown-item"
              onClick={() => {
                setProfileMenuOpen(false);
                if (status) openUserProfile(status.node_id);
              }}
            >
              <User size={14} /> Profilimi Gör
            </button>
            <button
              className="ds-dropdown-item"
              onClick={() => {
                setProfileMenuOpen(false);
                openCustomizeModal();
              }}
            >
              <Pencil size={14} /> Profili Özelleştir
            </button>
            <button
              className="ds-dropdown-item"
              onClick={() => {
                setProfileMenuOpen(false);
                setPairingCodeOut("");
                setDeviceModalOpen(true);
              }}
            >
              <Smartphone size={14} /> 2. Cihaz Anahtarlama
            </button>
            <button
              className="ds-dropdown-item"
              onClick={() => {
                setProfileMenuOpen(false);
                handleTriggerBotPost();
              }}
            >
              <Sparkles size={14} /> TestBot Gönderi Yapsın
            </button>

            <div className="ds-dropdown-sep" />

            <div className="ds-panel-label">
              <span>Kişisel Anahtarım</span>
              <button
                className="x-action-btn"
                onClick={() => setShowPersonalKey((v) => !v)}
              >
                {showPersonalKey ? <EyeOff size={12} /> : <Eye size={12} />}
              </button>
            </div>
            <div className="ds-key-box">
              {showPersonalKey
                ? status?.personal_key_hex || "..."
                : "••••••••••••••••••••••••••••"}
            </div>
            <div className="ds-key-actions">
              <button
                className="ds-mini-btn primary"
                onClick={async () => {
                  if (!status?.personal_key_hex) return;
                  await navigator.clipboard.writeText(status.personal_key_hex);
                  notify("Kişisel anahtarın panoya kopyalandı!");
                }}
              >
                <Copy size={12} /> Kopyala
              </button>
              <button
                className="ds-mini-btn danger"
                onClick={handleRotatePersonalKey}
                title="Acil Durum: Anahtarı Değiştir"
              >
                <RefreshCw size={12} />
              </button>
            </div>

            <div className="ds-depo-line" style={{ padding: "4px 0 0 0" }} title={status?.depo_path}>
              <FolderLock size={12} />
              <span className="ds-depo-path">{status?.depo_path ?? "./depo"}</span>
            </div>
          </div>
        </>
      )}

      {/* 3. Ana İçerik Alanı */}
      <main className="x-main">
        <header className="x-header">
          <div className="x-header-title">
            {mainView === "feed" && <span>Ana Akış — Sosyal Platform</span>}
            {mainView === "group" && <span># {activeGroup?.name ?? "Grup"}</span>}
            {mainView === "dashboard" && <span>Yetkili & Admin Dashboard</span>}
            {mainView === "admin" && <span>Admin Paneli — Yetkiler & Denetim</span>}
            {mainView === "dm" && (
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button className="btn-secondary" onClick={() => setMainView("feed")}>
                  <ArrowLeft size={14} /> Akış
                </button>
                <span>Özel Sohbet (DM): @{dmPeerUser?.nickname ?? "Kullanıcı"}</span>
              </div>
            )}
            {mainView === "profile" && (
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button className="btn-secondary" onClick={() => setMainView("feed")}>
                  <ArrowLeft size={14} /> Akışa Dön
                </button>
                <span>{profileUser?.nickname ?? "Profil"} Kanalı</span>
              </div>
            )}
          </div>

          <div className="header-right">
            {mainView === "group" && activeGroup && (
              <button
                className="btn-secondary"
                onClick={() => setGroupKeyOpen((v) => !v)}
              >
                <KeyRound size={13} /> Grup Anahtarı
              </button>
            )}
            <div className="e2ee-badge">
              <ShieldCheck size={14} />
              Iroh P2P • Anahtar Korumalı
            </div>

            <div className="bell-wrapper">
              <button
                className="bell-btn"
                onClick={() => setBellOpen((o) => !o)}
                title="Bildirimler"
              >
                <Bell size={18} />
                {unreadCount > 0 && <span className="bell-badge">{unreadCount}</span>}
              </button>

              {bellOpen && (
                <div className="notif-popover">
                  <div className="sidebar-title-row">
                    <strong style={{ fontSize: 13 }}>Bildirimler</strong>
                    <button className="x-action-btn" onClick={handleMarkNotificationsRead}>
                      Tümünü okundu yap
                    </button>
                  </div>
                  {notifications.length === 0 ? (
                    <div style={{ fontSize: 12, color: "#64748b", padding: "10px 0" }}>
                      Henüz yeni bildirim yok. Takip ettiğin kişiler paylaşım yaptığında burada görünür.
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <div key={n.id} className={`notif-item ${n.read ? "" : "unread"}`}>
                        <div style={{ fontWeight: 600 }}>{n.actor_name}</div>
                        <div style={{ color: "#cbd5e1", marginTop: 2 }}>{n.summary}</div>
                        <div className="x-time" style={{ marginTop: 3 }}>{formatTime(n.timestamp)}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          {groupKeyOpen && mainView === "group" && activeGroup && (
            <>
              <div className="ds-backdrop" onClick={() => setGroupKeyOpen(false)} />
              <div className="group-key-popover">
                <div className="ds-panel-label">
                  <span>{activeGroup.name} — Grup Anahtarı</span>
                  <button className="x-action-btn" onClick={() => setShowKey((v) => !v)}>
                    {showKey ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                </div>
                <div className="ds-key-box">
                  {showKey ? activeGroup.key_hex : "••••••••••••••••••••••••••••"}
                </div>
                <button className="ds-mini-btn primary" onClick={handleCopyInvite}>
                  <Copy size={12} /> Davet Bileti Kopyala
                </button>
                <div className="ds-key-actions">
                  <button
                    className="ds-mini-btn"
                    onClick={async () => {
                      await navigator.clipboard.writeText(activeGroup.key_hex);
                      notify("Anahtar kopyalandı");
                    }}
                  >
                    <KeyRound size={12} /> Anahtar
                  </button>
                  <button
                    className="ds-mini-btn danger"
                    onClick={async () => {
                      await invoke("rotate_group_key", { groupId: activeGroup.id });
                      await refreshGroups(activeGroup.id);
                      notify("Anahtar yenilendi");
                    }}
                    title="Anahtarı Yenile"
                  >
                    <RefreshCw size={12} />
                  </button>
                </div>
              </div>
            </>
          )}
        </header>

        {/* GÖRÜNÜM 1: ANA AKIŞ */}
        {mainView === "feed" && (
          <>
            <nav className="feed-tabs">
              <button
                className={`feed-tab ${feedTab === "videos" ? "active" : ""}`}
                onClick={() => setFeedTab("videos")}
              >
                <Video size={15} /> Videolar ({videos.length})
              </button>
              <button
                className={`feed-tab ${feedTab === "posts" ? "active" : ""}`}
                onClick={() => setFeedTab("posts")}
              >
                <MessageSquare size={15} /> Postlar & Bildiriler ({postsAndBildiriler.length})
              </button>
              <button
                className={`feed-tab ${feedTab === "follows" ? "active" : ""}`}
                onClick={() => setFeedTab("follows")}
              >
                <Users size={15} /> Takipleşme ({users.length})
              </button>
            </nav>

            {/* KISIM 1: VİDEOLAR (10sn Highlight + 100MB Parça Sistemi) */}
            {feedTab === "videos" && (
              <>
                <section className="x-composer">
                  <div className="btn-row" style={{ marginBottom: 8 }}>
                    <input
                      className="input-dark"
                      placeholder="Video başlığı..."
                      value={videoTitle}
                      onChange={(e) => setVideoTitle(e.target.value)}
                    />
                    <input
                      className="input-dark"
                      placeholder="Video URL (.mp4 / .webm)..."
                      value={videoUrl}
                      onChange={(e) => setVideoUrl(e.target.value)}
                    />
                  </div>
                  <div className="btn-row" style={{ marginBottom: 8 }}>
                    <input
                      className="input-dark"
                      placeholder="Veya 100 MB parçalama için yerel video yolu (ör. C:\video.mp4)"
                      value={localVideoPath}
                      onChange={(e) => setLocalVideoPath(e.target.value)}
                    />
                    <input
                      className="input-dark"
                      style={{ width: 170 }}
                      type="number"
                      min={0}
                      placeholder="10sn Highlight başlangıç (sn)"
                      value={highlightStart}
                      onChange={(e) => setHighlightStart(e.target.value)}
                      title="Videodan seçilen 10 saniyelik highlight başlangıç saniyesi"
                    />
                  </div>
                  <div className="composer-actions">
                    <input
                      className="input-dark"
                      placeholder="Video açıklaması..."
                      value={videoDesc}
                      onChange={(e) => setVideoDesc(e.target.value)}
                    />
                    <button className="btn-primary" onClick={handlePublishVideo}>
                      <Video size={14} /> Video Yayınla
                    </button>
                  </div>
                </section>

                <section className="x-feed">
                  {videos.length === 0 ? (
                    <div className="empty-state">
                      <Video size={36} />
                      <div>Henüz video yok. İlk videoyu sen paylaş!</div>
                    </div>
                  ) : (
                    <div className="video-grid">
                      {videos.map((v) => {
                        const liked = status ? v.liked_by.includes(status.node_id) : false;
                        const disliked = status ? v.disliked_by.includes(status.node_id) : false;
                        const hs = v.highlight_start ?? 0;
                        const he = v.highlight_end ?? hs + 10;
                        const mediaSrc = v.video_url ? `${v.video_url}#t=${hs},${he}` : undefined;
                        return (
                          <article key={v.id} className="video-card">
                            {mediaSrc ? (
                              <video className="video-player" controls src={mediaSrc} />
                            ) : (
                              <div className="video-player" style={{ display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8", flexDirection: "column", gap: 6 }}>
                                <Video size={26} />
                                <span style={{ fontSize: 12 }}>100 MB Parçalı P2P Video</span>
                              </div>
                            )}
                            <div className="video-info">
                              <div className="sidebar-title-row">
                                <strong style={{ fontSize: 14 }}>{v.title || "Video"}</strong>
                                <span className="highlight-pill">
                                  <Sparkles size={11} /> {hs}s–{he}s Highlight
                                </span>
                              </div>
                              <div className="x-post-meta">
                                {renderAvatarWithHover(v.author_id, v.author_name, `vid-${v.id}`)}
                                <span
                                  className="x-author"
                                  style={{ fontSize: 12, cursor: "pointer" }}
                                  onClick={() => openUserProfile(v.author_id)}
                                >
                                  @{v.author_name}
                                </span>
                                <span className="x-time">{formatTime(v.timestamp)}</span>
                              </div>
                              {v.content && <div className="x-text" style={{ fontSize: 13 }}>{v.content}</div>}

                              {v.video_manifest && (
                                <div className="chunk-box">
                                  <div>
                                    <div><strong>{v.video_manifest.file_name}</strong></div>
                                    <div className="x-time">
                                      {formatMB(v.video_manifest.total_bytes)} • {v.video_manifest.chunk_count} parça (100 MB/parça)
                                    </div>
                                  </div>
                                  <button className="btn-primary" onClick={() => handleDownloadVideo(v.id)}>
                                    <Download size={12} /> İndir
                                  </button>
                                </div>
                              )}

                              <div className="x-post-actions">
                                <button
                                  className={`reaction-btn ${liked ? "liked" : ""}`}
                                  onClick={() => handleReact(v.id, "like")}
                                >
                                  <ThumbsUp size={13} /> {v.liked_by.length}
                                </button>
                                <button
                                  className={`reaction-btn ${disliked ? "disliked" : ""}`}
                                  onClick={() => handleReact(v.id, "dislike")}
                                >
                                  <ThumbsDown size={13} /> {v.disliked_by.length}
                                </button>
                                {isPrivileged && (
                                  <button className="btn-danger" onClick={() => handleDeleteFeed(v.id)}>
                                    <Trash2 size={12} />
                                  </button>
                                )}
                              </div>

                              {renderComments(v.id)}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              </>
            )}

            {/* KISIM 2: POSTLAR & BİLDİRİLER */}
            {feedTab === "posts" && (
              <>
                <section className="x-composer">
                  <div className="btn-row" style={{ marginBottom: 8 }}>
                    <button
                      className={postKind === "post" ? "btn-primary" : "btn-secondary"}
                      onClick={() => setPostKind("post")}
                    >
                      <MessageSquare size={13} /> Post
                    </button>
                    <button
                      className={postKind === "bildiri" ? "btn-primary" : "btn-secondary"}
                      onClick={() => setPostKind("bildiri")}
                    >
                      <Megaphone size={13} /> Bildiri
                    </button>
                    {postKind === "bildiri" && (
                      <input
                        className="input-dark"
                        placeholder="Bildiri başlığı..."
                        value={postTitle}
                        onChange={(e) => setPostTitle(e.target.value)}
                      />
                    )}
                  </div>
                  <textarea
                    className="composer-textarea"
                    placeholder={postKind === "bildiri" ? "Resmi bildiri metnini yaz..." : "Neler oluyor? Akışta paylaş..."}
                    value={postContent}
                    onChange={(e) => setPostContent(e.target.value)}
                  />
                  <div className="btn-row" style={{ marginTop: 6, alignItems: "center" }}>
                    <ImageIcon size={14} color="#94a3b8" />
                    <input
                      className="input-dark"
                      placeholder="Resim veya GIF URL yapıştır (veya sağdan dosya seç)..."
                      value={postImageUrl}
                      onChange={(e) => setPostImageUrl(e.target.value)}
                    />
                    <input
                      type="file"
                      accept="image/*,.gif"
                      onChange={(e) => handleImageFile(e.target.files?.[0], setPostImageUrl)}
                      style={{ fontSize: 11, color: "#94a3b8", width: 170 }}
                    />
                  </div>
                  <div className="composer-actions">
                    <span className="x-time">Beğeni, Dislike ve Alt Yorumlar yalnızca Authorized / onaylı kullanıcılara açıktır</span>
                    <button className="btn-primary" onClick={handlePublishPost}>
                      <Send size={14} /> {postKind === "bildiri" ? "Bildiri Yayınla" : "Paylaş"}
                    </button>
                  </div>
                </section>

                <section className="x-feed">
                  {postsAndBildiriler.length === 0 ? (
                    <div className="empty-state">
                      <MessageSquare size={36} />
                      <div>Akışta henüz post veya bildiri yok.</div>
                    </div>
                  ) : (
                    postsAndBildiriler.map((item) => {
                      const liked = status ? item.liked_by.includes(status.node_id) : false;
                      const disliked = status ? item.disliked_by.includes(status.node_id) : false;
                      return (
                        <article key={item.id} className={`x-post ${item.kind === "bildiri" ? "bildiri" : ""}`}>
                          {renderAvatarWithHover(item.author_id, item.author_name, `post-${item.id}`)}
                          <div className="x-post-body">
                            <div className="x-post-meta">
                              <span
                                className="x-author"
                                style={{ cursor: "pointer" }}
                                onClick={() => openUserProfile(item.author_id)}
                              >
                                {item.author_name}
                              </span>
                              <span className={`role-tag ${item.author_role}`}>{item.author_role}</span>
                              {item.kind === "bildiri" && <span className="bildiri-tag">BİLDİRİ</span>}
                              {item.pinned && (
                                <span className="pin-badge">
                                  <Pin size={10} /> Sabitlendi
                                </span>
                              )}
                              <span className="x-time">• {formatTime(item.timestamp)}</span>
                            </div>
                            {item.title && <div style={{ fontWeight: 700, marginBottom: 4 }}>{item.title}</div>}
                            <div className="x-text">{item.content}</div>
                            {item.image_url && (
                              <img src={item.image_url} alt="Post medyası" className="post-media-img" />
                            )}
                            <div className="x-post-actions">
                              <button
                                className={`reaction-btn ${liked ? "liked" : ""}`}
                                onClick={() => handleReact(item.id, "like")}
                              >
                                <ThumbsUp size={13} /> {item.liked_by.length}
                              </button>
                              <button
                                className={`reaction-btn ${disliked ? "disliked" : ""}`}
                                onClick={() => handleReact(item.id, "dislike")}
                              >
                                <ThumbsDown size={13} /> {item.disliked_by.length}
                              </button>
                              {isPrivileged && (
                                <button className="x-action-btn" onClick={() => handleTogglePin(item.id)}>
                                  <Pin size={13} /> {item.pinned ? "Sabiti Kaldır" : "Sabitle"}
                                </button>
                              )}
                              {isPrivileged && (
                                <button className="x-action-btn" onClick={() => handleDeleteFeed(item.id)}>
                                  <Trash2 size={13} /> Kaldır
                                </button>
                              )}
                            </div>

                            {renderComments(item.id)}
                          </div>
                        </article>
                      );
                    })
                  )}
                </section>
              </>
            )}

            {/* KISIM 3: TAKİPLEŞME */}
            {feedTab === "follows" && (
              <section className="x-feed">
                <div className="user-grid">
                  {users.map((u) => {
                    const isMe = u.node_id === status?.node_id;
                    const following = me?.following.includes(u.node_id) ?? false;
                    return (
                      <div key={u.node_id} className="user-card">
                        <div className="sidebar-title-row">
                          <div
                            style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}
                            onClick={() => openUserProfile(u.node_id)}
                          >
                            <div className={`x-avatar ${isMe ? "mine" : ""}`}>
                              {u.avatar_url ? (
                                <img src={u.avatar_url} alt={u.nickname} className="avatar-img" />
                              ) : (
                                u.nickname.slice(0, 1).toUpperCase()
                              )}
                            </div>
                            <div>
                              <div style={{ fontWeight: 700 }}>{u.nickname}</div>
                              <div className="mono-small">@{u.handle || u.node_id.slice(0, 14)}</div>
                            </div>
                          </div>
                          <span className={`role-tag ${u.role}`}>{u.role}</span>
                        </div>
                        {u.bio && <div style={{ fontSize: 12, color: "#cbd5e1" }}>{u.bio}</div>}
                        <div className="follow-stats">
                          <span><strong>{u.followers.length}</strong> Takipçi</span>
                          <span><strong>{u.following.length}</strong> Takip</span>
                        </div>
                        <div className="btn-row">
                          <button className="btn-secondary" style={{ flex: 1 }} onClick={() => openUserProfile(u.node_id)}>
                            Profili Gör
                          </button>
                          {!isMe && (
                            <>
                              <button className="btn-secondary" onClick={() => openDmWith(u.node_id)} title="DM Gönder">
                                <Mail size={14} />
                              </button>
                              <button
                                className={following ? "btn-secondary" : "btn-primary"}
                                onClick={() => handleToggleFollow(u.node_id)}
                              >
                                {following ? <UserCheck size={14} /> : <UserPlus size={14} />}
                                {following ? "Takiptesin" : "Takip Et"}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}

        {/* GÖRÜNÜM: ÖZEL BİREBİR DM (+ 100MB Parçalı Video Teklifi) */}
        {mainView === "dm" && (
          <>
            <div className="dm-peer-bar">
              {users.filter((u) => u.node_id !== status?.node_id).length === 0 ? (
                <span className="x-time">Henüz DM atılabilecek kullanıcı yok.</span>
              ) : (
                users
                  .filter((u) => u.node_id !== status?.node_id)
                  .map((u) => (
                    <button
                      key={u.node_id}
                      className={dmPeerId === u.node_id ? "btn-primary" : "btn-secondary"}
                      onClick={() => setDmPeerId(u.node_id)}
                    >
                      @{u.nickname}
                    </button>
                  ))
              )}
              <button className="btn-secondary" style={{ marginLeft: "auto" }} onClick={handleTriggerBotPost}>
                <Sparkles size={13} /> Bot Test
              </button>
            </div>
            {dmPeerId && (
            <>
            <section className="x-composer">
              <textarea
                className="composer-textarea"
                placeholder={`@${dmPeerUser?.nickname ?? "Kullanıcı"} kişisine şifreli özel mesaj yaz...`}
                value={dmComposer}
                onChange={(e) => setDmComposer(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSendDm();
                  }
                }}
              />
              <div className="composer-actions">
                <input
                  className="input-dark"
                  placeholder="İsteğe bağlı video dosya yolu (100 MB parçalarla gönderilir, alıcı isterse indirir)"
                  value={dmVideoPath}
                  onChange={(e) => setDmVideoPath(e.target.value)}
                />
                <button className="btn-primary" onClick={handleSendDm}>
                  <Send size={14} /> Gönder
                </button>
              </div>
            </section>

            <section className="x-feed">
              {dmMessages.length === 0 ? (
                <div className="empty-state">
                  <Mail size={34} />
                  <div>Henüz özel mesaj yok. İlk şifreli DM'i gönder!</div>
                </div>
              ) : (
                [...dmMessages].reverse().map((m) => (
                  <article key={m.id} className="x-post">
                    <div className={`x-avatar ${m.is_mine ? "mine" : ""}`}>
                      {m.sender_name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="x-post-body">
                      <div className="x-post-meta">
                        <span className="x-author">{m.sender_name}</span>
                        <span className="x-time">• {formatTime(m.timestamp)}</span>
                      </div>
                      {m.content && <div className="x-text">{m.content}</div>}
                      {m.attachment && (
                        <div className="chunk-box">
                          <div>
                            <strong>{m.attachment.file_name}</strong>
                            <div className="x-time">
                              {formatMB(m.attachment.total_bytes)} • {m.attachment.chunk_count} parça (100 MB/parça)
                            </div>
                          </div>
                          {m.attachment.local_path ? (
                            <span className="e2ee-badge">İndirildi</span>
                          ) : (
                            <button
                              className="btn-primary"
                              onClick={() => handleDownloadDmAttachment(dmPeerId, m.id)}
                            >
                              <Download size={12} /> İndir
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                ))
              )}
            </section>
            </>
            )}
          </>
        )}

        {/* GÖRÜNÜM: YOUTUBE TARZI KULLANICI PROFİL SAYFASI */}
        {mainView === "profile" && profileUser && (
          <div className="yt-profile-page">
            <div className="yt-banner-wrap">
              {profileUser.banner_url && (
                <img src={profileUser.banner_url} alt="Banner" className="yt-banner-img" />
              )}
            </div>

            <div className="yt-profile-header">
              <div className="yt-profile-left">
                <div className="yt-avatar">
                  {profileUser.avatar_url ? (
                    <img src={profileUser.avatar_url} alt={profileUser.nickname} className="avatar-img" />
                  ) : (
                    profileUser.nickname.slice(0, 1).toUpperCase()
                  )}
                </div>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <h2 style={{ margin: 0 }}>{profileUser.nickname}</h2>
                    <span className={`role-tag ${profileUser.role}`}>{profileUser.role}</span>
                  </div>
                  <div className="x-handle">@{profileUser.handle || profileUser.node_id}</div>
                  {profileUser.bio && (
                    <div style={{ marginTop: 6, fontSize: 13.5, color: "#e2e8f0", maxWidth: 560 }}>
                      {profileUser.bio}
                    </div>
                  )}
                  <div className="yt-stats-bar">
                    <span><strong>{profileUser.followers.length}</strong> Takipçi</span>
                    <span><strong>{profileUser.following.length}</strong> Takip</span>
                    <span><strong>{profilePosts.length}</strong> Post</span>
                    <span><strong>{profileVideos.length}</strong> Video</span>
                  </div>
                </div>
              </div>

              {profileUser.node_id === status?.node_id ? (
                <button className="btn-primary" onClick={openCustomizeModal}>
                  <Pencil size={14} /> Özelleştir
                </button>
              ) : (
                <div className="btn-row">
                  <button className="btn-secondary" onClick={() => openDmWith(profileUser.node_id)}>
                    <Mail size={14} /> DM Gönder
                  </button>
                  <button
                    className={me?.following.includes(profileUser.node_id) ? "btn-secondary" : "btn-primary"}
                    onClick={() => handleToggleFollow(profileUser.node_id)}
                  >
                    {me?.following.includes(profileUser.node_id) ? "Takiptesin" : "Takip Et"}
                  </button>
                </div>
              )}
            </div>

            <section className="x-feed">
              {profileVideos.length > 0 && (
                <>
                  <h3 style={{ margin: "4px 0 8px 0" }}>Videolar ({profileVideos.length})</h3>
                  <div className="video-grid">
                    {profileVideos.map((v) => (
                      <article key={v.id} className="video-card">
                        {v.video_url && <video className="video-player" controls src={v.video_url} />}
                        <div className="video-info">
                          <strong>{v.title || "Video"}</strong>
                          <div className="x-time">{formatTime(v.timestamp)}</div>
                          {v.content && <div className="x-text" style={{ fontSize: 13 }}>{v.content}</div>}
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              )}

              <h3 style={{ margin: "12px 0 8px 0" }}>Postlar & Bildiriler ({profilePosts.length})</h3>
              {profilePosts.length === 0 ? (
                <div style={{ color: "#64748b", fontSize: 13 }}>Bu kullanıcının henüz postu yok.</div>
              ) : (
                profilePosts.map((item) => (
                  <article key={item.id} className={`x-post ${item.kind === "bildiri" ? "bildiri" : ""}`}>
                    <div className="x-post-body">
                      <div className="x-post-meta">
                        <strong>{item.author_name}</strong>
                        {item.kind === "bildiri" && <span className="bildiri-tag">BİLDİRİ</span>}
                        {item.pinned && (
                          <span className="pin-badge">
                            <Pin size={10} /> Sabitlendi
                          </span>
                        )}
                        <span className="x-time">• {formatTime(item.timestamp)}</span>
                      </div>
                      {item.title && <div style={{ fontWeight: 700, marginBottom: 4 }}>{item.title}</div>}
                      <div className="x-text">{item.content}</div>
                      {item.image_url && (
                        <img src={item.image_url} alt="Post medyası" className="post-media-img" />
                      )}
                    </div>
                  </article>
                ))
              )}
            </section>
          </div>
        )}

        {/* GÖRÜNÜM 2: ŞİFRELİ GRUP SOHBETİ */}
        {mainView === "group" && activeGroup && (
          <>
            <section className="x-composer">
              {groupReplyTo && (
                <div className="reply-banner">
                  <span>@{groupReplyTo.sender_name}: {groupReplyTo.content.slice(0, 45)}</span>
                  <button className="x-action-btn" onClick={() => setGroupReplyTo(null)}>
                    <X size={14} />
                  </button>
                </div>
              )}
              <textarea
                className="composer-textarea"
                placeholder={`#${activeGroup.name} grubuna şifreli mesaj yaz...`}
                value={groupComposer}
                onChange={(e) => setGroupComposer(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSendGroupMessage();
                  }
                }}
              />
              <div className="composer-actions">
                <span className="x-time">{activeGroup.peers.length} eş bağlı</span>
                <button className="btn-primary" onClick={handleSendGroupMessage}>
                  <Send size={14} /> Gönder
                </button>
              </div>
            </section>

            <section className="x-feed">
              {[...groupMessages].reverse().map((m) => (
                <article key={m.id} className="x-post">
                  <div className={`x-avatar ${m.is_mine ? "mine" : ""}`}>
                    {m.sender_name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="x-post-body">
                    <div className="x-post-meta">
                      <span className="x-author">{m.sender_name}</span>
                      <span className="x-time">• {formatTime(m.timestamp)}</span>
                    </div>
                    <div className="x-text">{m.content}</div>
                    <div className="x-post-actions">
                      <button className="x-action-btn" onClick={() => setGroupReplyTo(m)}>
                        <MessageSquareReply size={13} /> Yanıtla
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </section>
          </>
        )}

        {/* GÖRÜNÜM 3: ADMIN & AUTHORIZED DASHBOARD */}
        {mainView === "dashboard" && isPrivileged && (
          <section className="x-feed">
            <div className="stats-grid">
              <div className="stat-card">
                <span className="stat-value">{stats?.total_posts ?? 0}</span>
                <span className="stat-label">Toplam Post</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{stats?.total_videos ?? 0}</span>
                <span className="stat-label">Toplam Video</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{stats?.total_bildiri ?? 0}</span>
                <span className="stat-label">Toplam Bildiri</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{stats?.total_users ?? 0}</span>
                <span className="stat-label">Kayıtlı Kullanıcı</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{stats?.total_groups ?? 0}</span>
                <span className="stat-label">Şifreli Grup</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{stats?.total_audit_events ?? 0}</span>
                <span className="stat-label">Denetim Kaydı</span>
              </div>
            </div>

            <div className="card-box">
              <div className="card-label">Son Aktiviteler (Kim Ne Yaptı)</div>
              {auditLogs.slice(0, 15).map((log) => (
                <div key={log.id} className="audit-row">
                  <div>
                    <strong>@{log.actor_name}</strong> • <span style={{ color: "#93c5fd" }}>{log.action}</span> — {log.details}
                  </div>
                  <span className="x-time">{formatTime(log.timestamp)}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* GÖRÜNÜM 4: ADMIN PANELİ */}
        {mainView === "admin" && isAdmin && (
          <section className="x-feed">
            <div className="card-box">
              <div className="card-label">Kullanıcı Yetkileri (Kimde Hangi Yetki Var / Yetki Ver)</div>
              {users.map((u) => (
                <div key={u.node_id} className="card-box" style={{ background: "#12151f" }}>
                  <div className="sidebar-title-row">
                    <div>
                      <strong>@{u.nickname}</strong>{" "}
                      <span className="mono-small">({u.node_id.slice(0, 12)}...)</span>
                      {u.granted_by && (
                        <div className="x-time">Yetkiyi veren: {u.granted_by}</div>
                      )}
                    </div>
                    <div className="btn-row">
                      {(["member", "authorized", "admin"] as const).map((r) => {
                        const lockedAdmin = u.node_id === status?.node_id && u.role === "admin" && r !== "admin";
                        return (
                          <button
                            key={r}
                            className={u.role === r ? "btn-primary" : "btn-secondary"}
                            disabled={lockedAdmin}
                            title={lockedAdmin ? "Admin olan kullanıcı kendi rolünden çıkamaz" : ""}
                            style={lockedAdmin ? { opacity: 0.45, cursor: "not-allowed" } : undefined}
                            onClick={() => handleUpdateRole(u.node_id, r, u.permissions)}
                          >
                            {r}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="perm-chips">
                    {ALL_PERMISSIONS.map((p) => {
                      const has = u.permissions.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          className={`perm-chip ${has ? "active" : ""}`}
                          onClick={() => {
                            const next = has
                              ? u.permissions.filter((x) => x !== p.id)
                              : [...u.permissions, p.id];
                            handleUpdateRole(u.node_id, u.role, next);
                          }}
                        >
                          {has ? "✓ " : ""}{p.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="card-box">
              <div className="card-label">Tam Denetim Kaydı (depo/audit.jsonl)</div>
              {auditLogs.map((log) => (
                <div key={log.id} className="audit-row">
                  <div>
                    <strong>@{log.actor_name}</strong> [{log.action}] — {log.details}
                  </div>
                  <span className="x-time">{formatTime(log.timestamp)}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      {/* PROFIL ÖZELLEŞTİRME MODALI */}
      {profileModalOpen && (
        <div className="modal-backdrop" onClick={() => setProfileModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="sidebar-title-row">
              <strong>Profili Özelleştir</strong>
              <button className="x-action-btn" onClick={() => setProfileModalOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <div className="card-label">Görünen Ad</div>
            <input
              className="input-dark"
              value={editNickname}
              onChange={(e) => setEditNickname(e.target.value)}
              placeholder="Görünen adın"
            />

            <div className="card-label">Kullanıcı İsmi (@handle)</div>
            <input
              className="input-dark"
              value={editHandle}
              onChange={(e) => setEditHandle(e.target.value)}
              placeholder="ör. catowic"
            />

            <div className="card-label">Bio</div>
            <textarea
              className="input-dark"
              rows={3}
              value={editBio}
              onChange={(e) => setEditBio(e.target.value)}
              placeholder="Kendinden bahset..."
            />

            <div className="card-label">Profil Resmi (URL veya Dosya Seç)</div>
            <input
              className="input-dark"
              value={editAvatar}
              onChange={(e) => setEditAvatar(e.target.value)}
              placeholder="https://... veya aşağıdan dosya seç"
            />
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handleImageFile(e.target.files?.[0], setEditAvatar)}
              style={{ fontSize: 12, color: "#94a3b8" }}
            />

            <div className="card-label">Banner Resmi (URL veya Dosya Seç)</div>
            <input
              className="input-dark"
              value={editBanner}
              onChange={(e) => setEditBanner(e.target.value)}
              placeholder="https://... veya aşağıdan dosya seç"
            />
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handleImageFile(e.target.files?.[0], setEditBanner)}
              style={{ fontSize: 12, color: "#94a3b8" }}
            />

            <button className="btn-primary" onClick={handleSaveProfile}>
              Kaydet
            </button>
          </div>
        </div>
      )}

      {/* 2. CİHAZ ANAHTARLAMA MODALI */}
      {deviceModalOpen && (
        <div className="modal-backdrop" onClick={() => setDeviceModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="sidebar-title-row">
              <strong>2 Cihazlı Hesap Anahtarlama</strong>
              <button className="x-action-btn" onClick={() => setDeviceModalOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="btn-row">
              <button
                className={deviceTab === "export" ? "btn-primary" : "btn-secondary"}
                style={{ flex: 1 }}
                onClick={() => setDeviceTab("export")}
              >
                2. Cihaza Kod Üret
              </button>
              <button
                className={deviceTab === "import" ? "btn-primary" : "btn-secondary"}
                style={{ flex: 1 }}
                onClick={() => setDeviceTab("import")}
              >
                Kodu Bu Cihaza Gir
              </button>
            </div>

            {deviceTab === "export" ? (
              <>
                <div style={{ fontSize: 12, color: "#94a3b8" }}>
                  Aynı hesabı en fazla 2 cihazda kullanmak için tek kullanımlık anahtarlama kodu üretin:
                </div>
                <button className="btn-primary" onClick={handleGenerateDeviceCode}>
                  <Smartphone size={14} /> Cihaz Kodu Üret & Kopyala
                </button>
                {pairingCodeOut && <div className="key-preview">{pairingCodeOut}</div>}
              </>
            ) : (
              <>
                <textarea
                  className="input-dark"
                  rows={4}
                  placeholder="1. cihazdan aldığın krd-dev1:... kodunu yapıştır"
                  value={pairingCodeIn}
                  onChange={(e) => setPairingCodeIn(e.target.value)}
                />
                <button className="btn-primary" onClick={handleLinkSecondDevice}>
                  Bu Cihazı Hesaba Bağla
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Grup Kur / Katıl Modalı */}
      {modalOpen && (
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="sidebar-title-row">
              <strong>{modalTab === "create" ? "Yeni Şifreli Grup Kur" : "Davet Bileti ile Katıl"}</strong>
              <button className="x-action-btn" onClick={() => setModalOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="btn-row">
              <button
                className={modalTab === "create" ? "btn-primary" : "btn-secondary"}
                style={{ flex: 1 }}
                onClick={() => setModalTab("create")}
              >
                Yeni Grup Kur
              </button>
              <button
                className={modalTab === "join" ? "btn-primary" : "btn-secondary"}
                style={{ flex: 1 }}
                onClick={() => setModalTab("join")}
              >
                Bilet / Anahtar Gir
              </button>
            </div>
            {modalTab === "create" ? (
              <>
                <input
                  className="input-dark"
                  placeholder="Grup adı..."
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                />
                <button className="btn-primary" onClick={handleCreateGroup}>
                  Grubu Oluştur
                </button>
              </>
            ) : (
              <>
                <textarea
                  className="input-dark"
                  rows={4}
                  placeholder="krd1:... davet biletini yapıştır"
                  value={ticketInput}
                  onChange={(e) => setTicketInput(e.target.value)}
                />
                <button className="btn-primary" onClick={handleJoinGroup}>
                  Gruba Katıl ve Bağlan
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

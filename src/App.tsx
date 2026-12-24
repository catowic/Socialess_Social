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
  Users,
  FolderLock,
  Eye,
  EyeOff,
  X,
  Bell,
  MessageSquare,
  UserPlus,
  UserCheck,
  LayoutDashboard,
  UserCog,
  Pencil,
  ArrowLeft,
  Mail,
  Sparkles,
  Pin,
  Smartphone,
  Home,
  Settings,
  User,
  Download,
  CheckCircle2,
  Server,
  HardDrive,
  Volume2,
  VolumeX,
  LogOut,
  UserMinus,
  Mic,
  MicOff,
  Headphones,
  HeadphoneOff,
  PhoneCall,
  PhoneOff,
  SlidersHorizontal,
  Languages,
} from "lucide-react";
import { CommentThreadFeed, type ThreadPostItem } from "./components/ui/comment-thread";
import { VoiceEngine, listAudioInputs, playVoiceSfx, type AudioInputDevice } from "./utils/voiceEngine";
import { getSavedLang, saveLang, t, type I18nKey, type Lang } from "./utils/i18n";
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
  description?: string;
  key_hex: string;
  peers: PeerInfo[];
  created_at: string;
}

interface GroupMemberStatus {
  node_id: string;
  nickname: string;
  online: boolean;
  last_seen: string;
  is_me: boolean;
}

interface SyncConfig {
  server_addr_json: string;
  cursors: Record<string, number>;
}

interface StorageUsage {
  total_bytes: number;
  feed_bytes: number;
  dms_bytes: number;
  chats_bytes: number;
  audit_bytes: number;
  dm_file_count: number;
  feed_item_count: number;
  suggestions: string[];
}

interface TypingEvent {
  group_id: string;
  sender_id: string;
  sender_name: string;
}

interface VoiceParticipant {
  node_id: string;
  nickname: string;
  muted: boolean;
  deafened: boolean;
}

interface VoiceSnapshot {
  active_group_id: string | null;
  muted: boolean;
  deafened: boolean;
  rooms: Record<string, VoiceParticipant[]>;
}

interface VoiceAudioEvent {
  group_id: string;
  sender_id: string;
  sender_name: string;
  pcm_b64: string;
}

interface DirectMessage {
  id: string;
  peer_id: string;
  sender_id: string;
  sender_name: string;
  content: string;
  timestamp: string;
  is_mine: boolean;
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
  total_comments: number;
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

interface UpdateCheckResult {
  current_version: string;
  current_commit: string;
  latest_version: string;
  latest_commit: string;
  has_update: boolean;
  release_notes: string;
  download_url: string;
  asset_name: string;
  published_at: string;
  sha256: string;
  size_bytes: number;
  is_dev_build: boolean;
  status_message: string;
}

interface UpdateProgressEvent {
  stage: "downloading" | "verifying" | "installing" | string;
  downloaded: number;
  total: number;
  percent: number;
}

const ALL_PERMISSIONS: { id: string; tr: string; en: string }[] = [
  { id: "post", tr: "Twit", en: "Tweet" },
  { id: "bildiri", tr: "Bildiri", en: "Announcement" },
  { id: "comment", tr: "Yorum", en: "Reply" },
  { id: "react", tr: "Beğeni/Dislike", en: "Like/Dislike" },
  { id: "moderate", tr: "Moderasyon", en: "Moderation" },
  { id: "view_dashboard", tr: "Dashboard", en: "Dashboard" },
  { id: "manage_roles", tr: "Yetki Ver", en: "Manage Roles" },
];

const AUDIT_ACTION_LABELS: Record<string, { tr: string; en: string }> = {
  ROLE_GRANTED: { tr: "YETKİ VERİLDİ", en: "ROLE GRANTED" },
  PUBLISH_POST: { tr: "TWİT PAYLAŞILDI", en: "TWEET POSTED" },
  PUBLISH_BILDIRI: { tr: "BİLDİRİ YAYINLANDI", en: "ANNOUNCEMENT POSTED" },
  PUBLISH_COMMENT: { tr: "YANIT YAZILDI", en: "REPLY POSTED" },
  BOT_TEST_POST: { tr: "BOT TEST TWİTİ", en: "BOT TEST TWEET" },
  FOLLOW_USER: { tr: "TAKİP EDİLDİ", en: "FOLLOWED" },
  UNFOLLOW_USER: { tr: "TAKİPTEN ÇIKILDI", en: "UNFOLLOWED" },
  DM_SEND: { tr: "DM GÖNDERİLDİ", en: "DM SENT" },
  MODERATE_DELETE: { tr: "TWİT SİLİNDİ", en: "TWEET DELETED" },
  PIN_POST: { tr: "PROFİLE SABİTLENDİ", en: "PINNED TO PROFILE" },
  UNPIN_POST: { tr: "SABİT KALDIRILDI", en: "UNPINNED" },
  KICK_MEMBER: { tr: "ÜYE ÇIKARILDI", en: "MEMBER KICKED" },
  LEAVE_GROUP: { tr: "GRUPTAN AYRILDI", en: "LEFT GROUP" },
  DEVICE_PAIR_CODE: { tr: "2. CİHAZ KODU", en: "2ND DEVICE CODE" },
  DEVICE_LINKED: { tr: "2. CİHAZ BAĞLANDI", en: "2ND DEVICE LINKED" },
};

type MainView = "feed" | "group" | "dashboard" | "admin" | "profile" | "dm";
type FeedTab = "posts" | "follows";

export default function App() {
  const [lang, setLang] = useState<Lang>(getSavedLang);
  const tr = (k: I18nKey) => t(lang, k);
  const formatAuditAction = (action: string) => AUDIT_ACTION_LABELS[action]?.[lang] ?? action;
  const formatAuditDetails = (details: string) => {
    if (lang === "en") {
      return details
        .replace(/\bbildiri\b/gi, "announcement")
        .replace(/\bAlıcı:/g, "Recipient:")
        .replace(/\bHedef:/g, "Target:")
        .replace(/\bSilinen ID:/g, "Deleted ID:")
        .replace(/\bGrup:/g, "Group:")
        .replace(/\bGrup ID:/g, "Group ID:")
        .replace(/\bÇıkarılan:/g, "Kicked:")
        .replace(/\(anahtar yenilendi\)/g, "(key rotated)");
    }
    return details;
  };
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const toggleLang = () => {
    setLang((prev) => {
      const next: Lang = prev === "tr" ? "en" : "tr";
      saveLang(next);
      return next;
    });
  };
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [online, setOnline] = useState(false);
  const [mainView, setMainView] = useState<MainView>("feed");
  const [feedTab, setFeedTab] = useState<FeedTab>("posts");

  // Groups
  const [groups, setGroups] = useState<Group[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [composerGroupId, setComposerGroupId] = useState<string>("");
  const [showKey, setShowKey] = useState(false);
  const [showPersonalKey, setShowPersonalKey] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [groupKeyOpen, setGroupKeyOpen] = useState(false);
  const [railTooltip, setRailTooltip] = useState<{ label: string; top: number; left: number } | null>(null);

  // Feed & Composer
  const [feedItems, setFeedItems] = useState<ThreadPostItem[]>([]);
  const [users, setUsers] = useState<NetworkUser[]>([]);
  const [postKind, setPostKind] = useState<"post" | "bildiri">("post");
  const [postTitle, setPostTitle] = useState("");
  const [postContent, setPostContent] = useState("");
  const [postImageUrl, setPostImageUrl] = useState("");
  const [quotedPost, setQuotedPost] = useState<ThreadPostItem | null>(null);

  // Group Members, Management & Typing
  const [groupManageOpen, setGroupManageOpen] = useState(false);
  const [groupMembers, setGroupMembers] = useState<GroupMemberStatus[]>([]);
  const [editGroupName, setEditGroupName] = useState("");
  const [editGroupDesc, setEditGroupDesc] = useState("");
  const [typingByGroup, setTypingByGroup] = useState<Record<string, Record<string, { name: string; at: number }>>>({});
  const lastTypingSentRef = useRef<number>(0);

  // Sync Server Modal
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncServerInput, setSyncServerInput] = useState("");
  const [syncing, setSyncing] = useState(false);

  // Storage Cleanup Modal
  const [storageModalOpen, setStorageModalOpen] = useState(false);
  const [storageUsage, setStorageUsage] = useState<StorageUsage | null>(null);

  // Desktop Notification & Sound Preference
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem("kordon_sound_notif") !== "off";
    } catch {
      return true;
    }
  });
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  // P2P Voice Chat State
  const voiceEngineRef = useRef<VoiceEngine | null>(null);
  const [voiceState, setVoiceState] = useState<VoiceSnapshot>({
    active_group_id: null,
    muted: false,
    deafened: false,
    rooms: {},
  });
  const voiceStateRef = useRef<VoiceSnapshot>(voiceState);
  voiceStateRef.current = voiceState;
  const [voiceLoopback, setVoiceLoopback] = useState(false);
  const voiceLoopbackRef = useRef(false);
  voiceLoopbackRef.current = voiceLoopback;
  const [micBlockedByOs, setMicBlockedByOs] = useState(false);
  const [speakingPeers, setSpeakingPeers] = useState<Record<string, number>>({});
  const myNodeIdRef = useRef<string>("");
  myNodeIdRef.current = status?.node_id ?? "";

  // Voice Settings (Discord-style)
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);
  const [audioInputs, setAudioInputs] = useState<AudioInputDevice[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>(() => localStorage.getItem("kordon_mic_id") || "");
  const [vadThreshold, setVadThreshold] = useState<number>(() => Number(localStorage.getItem("kordon_vad") || "0.015"));
  const [inputGain, setInputGain] = useState<number>(() => Number(localStorage.getItem("kordon_in_gain") || "1"));
  const [masterVolume, setMasterVolume] = useState<number>(() => Number(localStorage.getItem("kordon_master_vol") || "1"));
  const [pttMode, setPttMode] = useState<boolean>(() => localStorage.getItem("kordon_ptt_mode") === "1");
  const [pttKey, setPttKey] = useState<string>(() => localStorage.getItem("kordon_ptt_key") || "KeyV");
  const [capturingPttKey, setCapturingPttKey] = useState(false);
  const [pttActive, setPttActive] = useState(false);
  const pttPressedRef = useRef(false);
  const [micLevel, setMicLevel] = useState(0);
  const [peerVolumes, setPeerVolumes] = useState<Record<string, number>>({});

  // DM State
  const [dmPeerId, setDmPeerId] = useState<string | null>(null);
  const dmPeerIdRef = useRef<string | null>(null);
  dmPeerIdRef.current = dmPeerId;
  const [dmMessages, setDmMessages] = useState<DirectMessage[]>([]);
  const [dmComposer, setDmComposer] = useState("");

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

  // Auto-Updater State
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const activeGroup = groups.find((g) => g.id === activeGroupId) ?? null;
  const isAdmin = status?.role === "admin";
  const isPrivileged = status?.role === "admin" || status?.role === "authorized";
  const unreadCount = notifications.filter((n) => !n.read).length;
  const me = users.find((u) => u.node_id === status?.node_id);
  const canComment =
    isPrivileged || (me?.permissions.includes("comment") ?? false) || (me?.permissions.includes("verified") ?? false);

  const showRailTip = (e: React.MouseEvent<HTMLElement>, label: string) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setRailTooltip({ label, top: rect.top + rect.height / 2, left: rect.right + 10 });
  };
  const hideRailTip = () => setRailTooltip(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const playNotificationChime = () => {
    if (!soundEnabledRef.current) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.23);
    } catch {
      // ignore audio error
    }
  };

  const fireDesktopNotification = (title: string, body: string) => {
    playNotificationChime();
    if (!soundEnabledRef.current) return;
    try {
      if ("Notification" in window) {
        if (Notification.permission === "granted") {
          new Notification(title, { body });
        } else if (Notification.permission === "default") {
          Notification.requestPermission().then((perm) => {
            if (perm === "granted") new Notification(title, { body });
          });
        }
      }
    } catch {
      // ignore notification error
    }
  };

  const loadAllSocial = async () => {
    try {
      const [f, u, n] = await Promise.all([
        invoke<ThreadPostItem[]>("get_feed", { groupId: null, kind: "all" }),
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
    if (selectId) {
      setActiveGroupId(selectId);
      setComposerGroupId(selectId);
    } else if (!composerGroupId && list.length > 0) {
      setComposerGroupId(list[0].id);
    }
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
      // Arka planda sessizce güncelleme kontrolü yap (kullanıcı istediğinde indirir)
      try {
        const upd = await invoke<UpdateCheckResult>("check_for_update");
        setUpdateInfo(upd);
      } catch {
        // Çevrimdışıysa sessiz geç
      }
    })();

    const u1 = listen<boolean>("network-online", () => {
      setOnline(true);
      invoke<AppStatus>("get_status").then(setStatus).catch(() => {});
      loadAllSocial();
      // Yapılandırılmış sync sunucusu varsa çevrimdışı kaçırılan twitleri çek
      invoke<SyncConfig>("get_sync_config")
        .then((cfg) => {
          if (cfg.server_addr_json) {
            invoke<number>("sync_now")
              .then((n) => {
                if (n > 0) loadAllSocial();
              })
              .catch(() => {});
          }
        })
        .catch(() => {});
    });
    const u3 = listen<ThreadPostItem>("feed-updated", () => loadAllSocial());
    const u4 = listen<NotificationItem>("new-notification", (ev) => {
      setNotifications((prev) => [ev.payload, ...prev]);
      fireDesktopNotification(`Kordon P2P — ${ev.payload.actor_name}`, ev.payload.summary);
    });
    const u5 = listen("users-updated", () => loadAllSocial());
    const u6 = listen("groups-updated", () => refreshGroups());
    const u7 = listen<DirectMessage>("new-dm", (ev) => {
      const dm = ev.payload;
      if (dm.peer_id === dmPeerIdRef.current) {
        setDmMessages((prev) => (prev.some((m) => m.id === dm.id) ? prev : [...prev, dm]));
      }
      if (!dm.is_mine) {
        fireDesktopNotification(`Yeni DM — @${dm.sender_name}`, dm.content);
      }
    });
    const u8 = listen<UpdateProgressEvent>("update-progress", (ev) => {
      setUpdateProgress(ev.payload);
    });
    const u9 = listen<TypingEvent>("peer-typing", (ev) => {
      const { group_id, sender_id, sender_name } = ev.payload;
      setTypingByGroup((prev) => ({
        ...prev,
        [group_id]: {
          ...(prev[group_id] || {}),
          [sender_id]: { name: sender_name, at: Date.now() },
        },
      }));
    });
    const u10 = listen<VoiceSnapshot>("voice-state-updated", (ev) => {
      setVoiceState(ev.payload);
    });
    const u11 = listen<VoiceAudioEvent>("voice-audio", (ev) => {
      const { sender_id, pcm_b64 } = ev.payload;
      if (voiceStateRef.current.deafened) return;
      if (!voiceEngineRef.current) voiceEngineRef.current = new VoiceEngine();
      voiceEngineRef.current.playRemotePcm(sender_id, pcm_b64);
      setSpeakingPeers((prev) => ({ ...prev, [sender_id]: Date.now() }));
    });

    invoke<VoiceSnapshot>("get_voice_state").then(setVoiceState).catch(() => {});

    const typingCleanup = window.setInterval(() => {
      const now = Date.now();
      setTypingByGroup((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [gid, map] of Object.entries(prev)) {
          const kept: Record<string, { name: string; at: number }> = {};
          for (const [uid, info] of Object.entries(map)) {
            if (now - info.at < 3500) kept[uid] = info;
            else changed = true;
          }
          if (Object.keys(kept).length > 0) next[gid] = kept;
        }
        return changed ? next : prev;
      });
      setSpeakingPeers((prev) => {
        let changed = false;
        const next: Record<string, number> = {};
        for (const [uid, ts] of Object.entries(prev)) {
          if (now - ts < 500) next[uid] = ts;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 450);

    return () => {
      window.clearInterval(typingCleanup);
      voiceEngineRef.current?.dispose();
      u1.then((f) => f());
      u3.then((f) => f());
      u4.then((f) => f());
      u5.then((f) => f());
      u6.then((f) => f());
      u7.then((f) => f());
      u8.then((f) => f());
      u9.then((f) => f());
      u10.then((f) => f());
      u11.then((f) => f());
    };
  }, []);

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

  const handlePublishToGroup = async (targetGroupId: string) => {
    if (!targetGroupId) {
      notify("Twit paylaşmak için önce bir arkadaş grubu seç veya oluştur!");
      return;
    }
    if (!postContent.trim() && !postImageUrl.trim()) return;
    try {
      await invoke<ThreadPostItem>("publish_feed_item", {
        groupId: targetGroupId,
        kind: postKind,
        title: postKind === "bildiri" ? postTitle || "Resmi Bildiri" : null,
        content: postContent,
        imageUrl: postImageUrl || null,
        replyTo: null,
        quotedItemId: quotedPost?.id ?? null,
      });
      setPostTitle("");
      setPostContent("");
      setPostImageUrl("");
      setQuotedPost(null);
      await loadAllSocial();
      notify(postKind === "bildiri" ? "Grup bildirisi yayınlandı" : "Grup twiti paylaşıldı");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleEditPost = async (itemId: string, content: string) => {
    try {
      const updated = await invoke<ThreadPostItem>("edit_feed_item", { itemId, content });
      setFeedItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      notify("Twit güncellendi");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleComposerTyping = (groupId: string) => {
    if (!groupId) return;
    const now = Date.now();
    if (now - lastTypingSentRef.current < 2000) return;
    lastTypingSentRef.current = now;
    invoke("send_typing", { groupId }).catch(() => {});
  };

  const openGroupManage = async (grp: Group) => {
    setEditGroupName(grp.name);
    setEditGroupDesc(grp.description ?? "");
    setGroupManageOpen(true);
    setGroupKeyOpen(false);
    try {
      const members = await invoke<GroupMemberStatus[]>("get_group_members", { groupId: grp.id });
      setGroupMembers(members);
    } catch {
      setGroupMembers([]);
    }
  };

  const handleSaveGroupInfo = async () => {
    if (!activeGroup) return;
    try {
      await invoke("update_group_info", {
        groupId: activeGroup.id,
        name: editGroupName,
        description: editGroupDesc,
      });
      await refreshGroups(activeGroup.id);
      notify("Grup bilgileri güncellendi");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleKickMember = async (targetNodeId: string) => {
    if (!activeGroup) return;
    try {
      await invoke("kick_group_member", { groupId: activeGroup.id, targetNodeId });
      await refreshGroups(activeGroup.id);
      const members = await invoke<GroupMemberStatus[]>("get_group_members", { groupId: activeGroup.id });
      setGroupMembers(members);
      notify("Üye çıkarıldı ve grup anahtarı otomatik yenilendi!");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleLeaveGroup = async () => {
    if (!activeGroup) return;
    try {
      await invoke("leave_group", { groupId: activeGroup.id });
      setGroupManageOpen(false);
      setActiveGroupId(null);
      setMainView("feed");
      await Promise.all([refreshGroups(), loadAllSocial()]);
      notify("Gruptan ayrıldın");
    } catch (e) {
      notify(String(e));
    }
  };

  const openSyncModal = async () => {
    setSyncModalOpen(true);
    try {
      const cfg = await invoke<SyncConfig>("get_sync_config");
      setSyncServerInput(cfg.server_addr_json || "");
    } catch {
      setSyncServerInput("");
    }
  };

  const handleSaveSyncServer = async () => {
    try {
      await invoke("set_sync_server", { serverAddrJson: syncServerInput });
      notify("Sync sunucu adresi kaydedildi");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      await invoke("set_sync_server", { serverAddrJson: syncServerInput });
      const count = await invoke<number>("sync_now");
      await loadAllSocial();
      notify(count > 0 ? `${count} yeni çevrimdışı twit eşitlendi!` : "Eşitleme tamamlandı, yeni twit yok.");
    } catch (e) {
      notify(String(e));
    } finally {
      setSyncing(false);
    }
  };

  const openStorageModal = async () => {
    setStorageModalOpen(true);
    try {
      const usage = await invoke<StorageUsage>("get_storage_usage");
      setStorageUsage(usage);
    } catch (e) {
      notify(String(e));
    }
  };

  const handleCleanupStorage = async (target: "dms" | "old_feed" | "audit") => {
    try {
      const msg = await invoke<string>("cleanup_storage", { target });
      const usage = await invoke<StorageUsage>("get_storage_usage");
      setStorageUsage(usage);
      await loadAllSocial();
      notify(msg);
    } catch (e) {
      notify(String(e));
    }
  };

  const toggleSoundNotif = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("kordon_sound_notif", next ? "on" : "off");
      } catch {
        // ignore
      }
      if (next && "Notification" in window && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
      return next;
    });
  };

  useEffect(() => {
    voiceEngineRef.current?.updateCaptureSettings({
      inputGain,
      vadThreshold,
      pttMode,
      isPttPressed: () => pttPressedRef.current,
    });
    voiceEngineRef.current?.setMasterVolume(masterVolume);
    try {
      localStorage.setItem("kordon_mic_id", selectedMicId);
      localStorage.setItem("kordon_vad", String(vadThreshold));
      localStorage.setItem("kordon_in_gain", String(inputGain));
      localStorage.setItem("kordon_master_vol", String(masterVolume));
      localStorage.setItem("kordon_ptt_mode", pttMode ? "1" : "0");
      localStorage.setItem("kordon_ptt_key", pttKey);
    } catch {
      // ignore
    }
  }, [selectedMicId, vadThreshold, inputGain, masterVolume, pttMode, pttKey]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (capturingPttKey) {
        e.preventDefault();
        setPttKey(e.code);
        setCapturingPttKey(false);
        return;
      }
      if (!pttMode) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === pttKey && !pttPressedRef.current) {
        pttPressedRef.current = true;
        setPttActive(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === pttKey && pttPressedRef.current) {
        pttPressedRef.current = false;
        setPttActive(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [pttMode, pttKey, capturingPttKey]);

  const refreshAudioDevices = async () => {
    try {
      const devs = await listAudioInputs();
      setAudioInputs(devs);
    } catch {
      setAudioInputs([]);
    }
  };

  const startMicCaptureForGroup = async (groupId: string, overrideDeviceId?: string) => {
    if (!voiceEngineRef.current) voiceEngineRef.current = new VoiceEngine();
    voiceEngineRef.current.setMasterVolume(masterVolume);
    let lastMeterUpdate = 0;
    await voiceEngineRef.current.startCapture(
      (pcmB64, speaking, rms) => {
        const now = Date.now();
        if (now - lastMeterUpdate > 70) {
          lastMeterUpdate = now;
          setMicLevel(Math.min(1, rms * 5));
        }
        if (speaking && !voiceStateRef.current.muted) {
          const myId = myNodeIdRef.current;
          if (myId) {
            setSpeakingPeers((prev) => ({ ...prev, [myId]: now }));
          }
          if (pcmB64) {
            invoke("send_voice_frame", { groupId, pcmB64 }).catch(() => {});
            if (voiceLoopbackRef.current && !voiceStateRef.current.deafened) {
              voiceEngineRef.current?.playRemotePcm("self-loopback", pcmB64);
            }
          }
        }
      },
      {
        deviceId: overrideDeviceId !== undefined ? overrideDeviceId : selectedMicId || undefined,
        inputGain,
        vadThreshold,
        pttMode,
        isPttPressed: () => pttPressedRef.current,
      },
    );
    await refreshAudioDevices();
  };

  const handleSelectMicDevice = async (deviceId: string) => {
    setSelectedMicId(deviceId);
    if (voiceState.active_group_id) {
      try {
        await startMicCaptureForGroup(voiceState.active_group_id, deviceId);
        setMicBlockedByOs(false);
        notify("Mikrofon cihazı değiştirildi");
      } catch (e) {
        notify(`Mikrofon değiştirilemedi: ${String(e)}`);
      }
    }
  };

  const handleSetPeerVolume = (peerId: string, vol: number) => {
    setPeerVolumes((prev) => ({ ...prev, [peerId]: vol }));
    voiceEngineRef.current?.setPeerVolume(peerId, vol);
  };

  const handleJoinVoice = async (groupId: string) => {
    let micOk = true;
    try {
      await startMicCaptureForGroup(groupId);
      setMicBlockedByOs(false);
    } catch (e) {
      micOk = false;
      voiceEngineRef.current?.stopCapture();
      setMicBlockedByOs(true);
      const errText = String(e);
      if (errText.includes("Permission denied") || errText.includes("NotAllowedError")) {
        notify("Windows mikrofon izni kapalı — dinleme modunda katıldın. Sağdan 'Mikrofon İzni Aç' butonuna tıkla.");
      } else {
        notify(`Mikrofon açılamadı (${errText}) — dinleme modunda katıldın.`);
      }
    }

    try {
      const snap = await invoke<VoiceSnapshot>("join_voice_channel", { groupId });
      playVoiceSfx("join");
      if (!micOk) {
        const mutedSnap = await invoke<VoiceSnapshot>("set_voice_mute_deafen", {
          muted: true,
          deafened: false,
        });
        setVoiceState(mutedSnap);
      } else {
        setVoiceState(snap);
        notify("Sesli odaya bağlandın (24 kHz Uçtan Uca Şifreli P2P)");
      }
    } catch (e) {
      voiceEngineRef.current?.stopCapture();
      notify(`Sesli oda hatası: ${String(e)}`);
    }
  };

  const handleLeaveVoice = async () => {
    try {
      voiceEngineRef.current?.stopCapture();
      voiceEngineRef.current?.closePlayback();
      setVoiceLoopback(false);
      setMicBlockedByOs(false);
      setMicLevel(0);
      playVoiceSfx("leave");
      const snap = await invoke<VoiceSnapshot>("leave_voice_channel");
      setVoiceState(snap);
      notify("Sesli odadan ayrıldın");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleToggleMute = async () => {
    const nextMuted = !voiceState.muted;
    if (!nextMuted && micBlockedByOs && voiceState.active_group_id) {
      try {
        await startMicCaptureForGroup(voiceState.active_group_id);
        setMicBlockedByOs(false);
      } catch (e) {
        notify(`Mikrofon açılamadı: ${String(e)} (Windows iznini açtıysan uygulamayı kapatıp tekrar aç)`);
        return;
      }
    }
    try {
      playVoiceSfx(nextMuted ? "mute" : "unmute");
      const snap = await invoke<VoiceSnapshot>("set_voice_mute_deafen", {
        muted: nextMuted,
        deafened: voiceState.deafened,
      });
      setVoiceState(snap);
    } catch (e) {
      notify(String(e));
    }
  };

  const handleToggleDeafen = async () => {
    const nextDeafened = !voiceState.deafened;
    const nextMuted = nextDeafened ? true : voiceState.muted;
    try {
      const snap = await invoke<VoiceSnapshot>("set_voice_mute_deafen", {
        muted: nextMuted,
        deafened: nextDeafened,
      });
      setVoiceState(snap);
    } catch (e) {
      notify(String(e));
    }
  };

  const handleAddComment = async (parentId: string, groupId: string, text: string) => {
    try {
      await invoke<ThreadPostItem>("publish_feed_item", {
        groupId: groupId || activeGroupId || composerGroupId,
        kind: "comment",
        title: null,
        content: text,
        imageUrl: null,
        replyTo: parentId,
      });
      await loadAllSocial();
    } catch (e) {
      notify(String(e));
    }
  };

  const handleTogglePin = async (itemId: string) => {
    try {
      const updated = await invoke<ThreadPostItem>("toggle_pin_feed_item", { itemId });
      setFeedItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      notify(updated.pinned ? "Twit profiline sabitlendi!" : "Sabitleme kaldırıldı");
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
      const updated = await invoke<ThreadPostItem>("react_feed_item", { itemId, reaction });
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
      notify("Twit kaldırıldı");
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
    if (!dmPeerId || !dmComposer.trim()) return;
    try {
      await invoke<DirectMessage>("send_dm", {
        peerId: dmPeerId,
        content: dmComposer,
      });
      setDmComposer("");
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
      notify("Acil durum: Kişisel anahtarın yenilendi!");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleTriggerBotPost = async () => {
    try {
      await invoke("trigger_test_bot_post", {
        groupId: mainView === "group" ? activeGroupId : composerGroupId || null,
      });
      await Promise.all([refreshGroups(), loadAllSocial()]);
      notify("Authorized @TestBot gruba yeni bir twit attı!");
    } catch (e) {
      notify(String(e));
    }
  };

  const handleCheckUpdate = async (openModal = true) => {
    if (openModal) setUpdateModalOpen(true);
    setUpdateChecking(true);
    setUpdateError(null);
    try {
      const res = await invoke<UpdateCheckResult>("check_for_update");
      setUpdateInfo(res);
    } catch (e) {
      setUpdateError(String(e));
    } finally {
      setUpdateChecking(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo?.download_url) return;
    setUpdateInstalling(true);
    setUpdateError(null);
    setUpdateProgress({ stage: "downloading", downloaded: 0, total: updateInfo.size_bytes || 0, percent: 0 });
    try {
      await invoke("install_update", {
        downloadUrl: updateInfo.download_url,
        expectedSha256: updateInfo.sha256 || "",
      });
    } catch (e) {
      setUpdateError(String(e));
      setUpdateInstalling(false);
      setUpdateProgress(null);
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
      notify(`"${grp.name}" twit grubu özel anahtarıyla kuruldu!`);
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
      notify(`"${grp.name}" twit grubuna katıldın!`);
    } catch (e) {
      notify(`Katılım hatası: ${String(e)}`);
    }
  };

  const handleCopyInvite = async () => {
    if (!activeGroup) return;
    const ticket = await invoke<string>("get_invite_ticket", { groupId: activeGroup.id });
    await navigator.clipboard.writeText(ticket);
    notify("Grup davet bileti kopyalandı! Tanıdıklarına göndererek gruba ekleyebilirsin.");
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

  const groupNamesMap: Record<string, string> = {};
  for (const g of groups) groupNamesMap[g.id] = g.name;

  const allPostsAndBildiriler = feedItems.filter((i) => i.kind === "post" || i.kind === "bildiri");
  const allComments = feedItems.filter((i) => i.kind === "comment");

  const activeGroupPosts = activeGroup
    ? allPostsAndBildiriler.filter((i) => i.group_id === activeGroup.id)
    : [];
  const activeGroupComments = activeGroup
    ? allComments.filter((i) => i.group_id === activeGroup.id)
    : [];

  const profileUser = selectedProfileId ? getUserById(selectedProfileId) : me ?? null;
  const profilePosts = profileUser
    ? [...allPostsAndBildiriler.filter((i) => i.author_id === profileUser.node_id)].sort(
        (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
      )
    : [];
  const dmPeerUser = dmPeerId ? getUserById(dmPeerId) : null;

  return (
    <div className="app-shell">
      {/* 1. Minimal Sabit İkon Sidebar (DC tarzı: Profil avatarı, Ana Akış, DM, Twit Grupları, Ayarlar) */}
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
            onMouseEnter={(e) => showRailTip(e, tr("rail_home"))}
            onMouseLeave={hideRailTip}
            aria-label={tr("rail_home")}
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
            onMouseEnter={(e) => showRailTip(e, tr("rail_dm"))}
            onMouseLeave={hideRailTip}
            aria-label={tr("rail_dm")}
          >
            <Mail size={20} strokeWidth={1.75} />
          </button>

          {isPrivileged && (
            <button
              className="rail-group-btn"
              onClick={() => setMainView("dashboard")}
              onMouseEnter={(e) => showRailTip(e, tr("rail_dashboard"))}
              onMouseLeave={hideRailTip}
              aria-label={tr("rail_dashboard")}
            >
              <LayoutDashboard size={20} strokeWidth={1.75} />
            </button>
          )}

          {isAdmin && (
            <button
              className="rail-group-btn"
              onClick={() => setMainView("admin")}
              onMouseEnter={(e) => showRailTip(e, tr("rail_admin"))}
              onMouseLeave={hideRailTip}
              aria-label={tr("rail_admin")}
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
              onMouseEnter={(e) => showRailTip(e, `${tr("rail_group_prefix")}: ${g.name}`)}
              onMouseLeave={hideRailTip}
              aria-label={g.name}
            >
              {g.name.slice(0, 2).toUpperCase()}
            </button>
          ))}

          <button
            className="rail-add-btn"
            onClick={() => setModalOpen(true)}
            onMouseEnter={(e) => showRailTip(e, tr("rail_add_group"))}
            onMouseLeave={hideRailTip}
            aria-label={tr("rail_add_group")}
          >
            <Plus size={19} strokeWidth={1.75} />
          </button>
        </nav>

        <div className="rail-bottom">
          <button
            className="rail-group-btn"
            onClick={openCustomizeModal}
            onMouseEnter={(e) => showRailTip(e, tr("rail_settings"))}
            onMouseLeave={hideRailTip}
            aria-label={tr("rail_settings")}
          >
            <Settings size={20} strokeWidth={1.75} />
          </button>
        </div>

        {railTooltip && !profileMenuOpen && (
          <div className="rail-tooltip" style={{ top: railTooltip.top, left: railTooltip.left }}>
            {railTooltip.label}
          </div>
        )}
      </aside>

      {/* Profil Avatarına Basınca Açılan Menü */}
      {profileMenuOpen && (
        <>
          <div className="ds-backdrop" onClick={() => setProfileMenuOpen(false)} />
          <div className="rail-profile-popover">
            <div className="sidebar-title-row">
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{status?.nickname}</div>
                <div className="x-time">{online ? tr("online_status") : tr("connecting_status")}</div>
              </div>
              <span className={`role-tag ${status?.role ?? "member"}`}>{status?.role ?? "member"}</span>
            </div>

            <div className="follow-stats">
              <span><strong>{me?.followers.length ?? 0}</strong> {tr("followers")}</span>
              <span><strong>{me?.following.length ?? 0}</strong> {tr("following")}</span>
            </div>

            <div className="ds-dropdown-sep" />

            <button
              className="ds-dropdown-item"
              onClick={() => {
                setProfileMenuOpen(false);
                if (status) openUserProfile(status.node_id);
              }}
            >
              <User size={14} /> {tr("view_my_profile")}
            </button>
            <button
              className="ds-dropdown-item"
              onClick={() => {
                setProfileMenuOpen(false);
                openCustomizeModal();
              }}
            >
              <Pencil size={14} /> {tr("customize_profile")}
            </button>
            <button
              className="ds-dropdown-item"
              onClick={() => {
                setProfileMenuOpen(false);
                setPairingCodeOut("");
                setDeviceModalOpen(true);
              }}
            >
              <Smartphone size={14} /> {tr("two_device_pairing")}
            </button>
            <button
              className="ds-dropdown-item"
              onClick={() => {
                setProfileMenuOpen(false);
                handleTriggerBotPost();
              }}
            >
              <Sparkles size={14} /> {tr("testbot_post")}
            </button>
            <button
              className="ds-dropdown-item"
              onClick={() => {
                setProfileMenuOpen(false);
                handleCheckUpdate(true);
              }}
            >
              <Download size={14} />
              <span>{tr("check_updates")}</span>
              {updateInfo?.has_update && <span className="update-dot" />}
            </button>
            <button
              className="ds-dropdown-item"
              onClick={() => {
                setProfileMenuOpen(false);
                openSyncModal();
              }}
            >
              <Server size={14} /> {tr("sync_server_menu")}
            </button>
            <button
              className="ds-dropdown-item"
              onClick={() => {
                setProfileMenuOpen(false);
                openStorageModal();
              }}
            >
              <HardDrive size={14} /> {tr("storage_menu")}
            </button>
            <button className="ds-dropdown-item" onClick={toggleSoundNotif}>
              {soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
              <span>{tr("desktop_notif_sound")}: {soundEnabled ? tr("on") : tr("off")}</span>
            </button>
            <button className="ds-dropdown-item" onClick={toggleLang}>
              <Languages size={14} />
              <span>{tr("language_label")}: <strong>{lang.toUpperCase()}</strong></span>
            </button>

            <div className="ds-dropdown-sep" />

            <div className="ds-panel-label">
              <span>{tr("my_personal_key")}</span>
              <button className="x-action-btn" onClick={() => setShowPersonalKey((v) => !v)}>
                {showPersonalKey ? <EyeOff size={12} /> : <Eye size={12} />}
              </button>
            </div>
            <div className="ds-key-box">
              {showPersonalKey ? status?.personal_key_hex || "..." : "••••••••••••••••••••••••••••"}
            </div>
            <div className="ds-key-actions">
              <button
                className="ds-mini-btn primary"
                onClick={async () => {
                  if (!status?.personal_key_hex) return;
                  await navigator.clipboard.writeText(status.personal_key_hex);
                  notify(lang === "en" ? "Personal key copied!" : "Kişisel anahtarın panoya kopyalandı!");
                }}
              >
                <Copy size={12} /> {tr("copy")}
              </button>
              <button
                className="ds-mini-btn danger"
                onClick={handleRotatePersonalKey}
                title={tr("rotate_key_tip")}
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

      {/* 2. Ana İçerik Alanı */}
      <main className="x-main">
        <header className="x-header">
          <div className="x-header-title">
            {mainView === "feed" && <span>{tr("header_feed")}</span>}
            {mainView === "group" && <span># {activeGroup?.name ?? tr("header_group_fallback")}</span>}
            {mainView === "dashboard" && <span>{tr("header_dashboard")}</span>}
            {mainView === "admin" && <span>{tr("header_admin")}</span>}
            {mainView === "dm" && (
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button className="btn-secondary" onClick={() => setMainView("feed")}>
                  <ArrowLeft size={14} /> {tr("back_feed")}
                </button>
                <span>{tr("header_dm")}: @{dmPeerUser?.nickname ?? "User"}</span>
              </div>
            )}
            {mainView === "profile" && (
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button className="btn-secondary" onClick={() => setMainView("feed")}>
                  <ArrowLeft size={14} /> {tr("back_to_feed")}
                </button>
                <span>{profileUser?.nickname ?? "Profile"}</span>
              </div>
            )}
          </div>

          <div className="header-right">
            <button className="btn-secondary" onClick={toggleLang} title={tr("language_label")}>
              <Languages size={13} /> {lang.toUpperCase()}
            </button>
            {updateInfo?.has_update && (
              <button
                className="update-pill-btn"
                onClick={() => setUpdateModalOpen(true)}
                title={tr("update_available")}
              >
                <Download size={13} />
                <span>{tr("update_available")} (v{updateInfo.latest_version})</span>
              </button>
            )}
            {mainView === "group" && activeGroup && (
              <>
                <button className="btn-secondary" onClick={() => openGroupManage(activeGroup)}>
                  <Users size={13} /> {tr("members_manage")}
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => {
                    setGroupManageOpen(false);
                    setGroupKeyOpen((v) => !v);
                  }}
                >
                  <KeyRound size={13} /> {tr("group_key_invite")}
                </button>
              </>
            )}
            <div className="e2ee-badge">
              <ShieldCheck size={14} />
              {tr("e2ee_badge")}
            </div>

            <div className="bell-wrapper">
              <button className="bell-btn" onClick={() => setBellOpen((o) => !o)} title={tr("notifications")}>
                <Bell size={18} />
                {unreadCount > 0 && <span className="bell-badge">{unreadCount}</span>}
              </button>

              {bellOpen && (
                <div className="notif-popover">
                  <div className="sidebar-title-row">
                    <strong style={{ fontSize: 13 }}>{tr("notifications")}</strong>
                    <button className="x-action-btn" onClick={handleMarkNotificationsRead}>
                      {tr("mark_all_read")}
                    </button>
                  </div>
                  {notifications.length === 0 ? (
                    <div style={{ fontSize: 12, color: "#71717a", padding: "10px 0" }}>
                      {tr("no_notifications")}
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <div key={n.id} className={`notif-item ${n.read ? "" : "unread"}`}>
                        <div style={{ fontWeight: 600 }}>{n.actor_name}</div>
                        <div style={{ color: "#e4e4e7", marginTop: 2 }}>{n.summary}</div>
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
                  <span>{activeGroup.name} — {tr("group_key_title")}</span>
                  <button className="x-action-btn" onClick={() => setShowKey((v) => !v)}>
                    {showKey ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                </div>
                <div className="ds-key-box">
                  {showKey ? activeGroup.key_hex : "••••••••••••••••••••••••••••"}
                </div>
                <button className="ds-mini-btn primary" onClick={handleCopyInvite}>
                  <Copy size={12} /> {tr("copy_invite_ticket")}
                </button>
                <div className="ds-key-actions">
                  <button
                    className="ds-mini-btn"
                    onClick={async () => {
                      await navigator.clipboard.writeText(activeGroup.key_hex);
                      notify(lang === "en" ? "Group key copied" : "Anahtar kopyalandı");
                    }}
                  >
                    <KeyRound size={12} /> {tr("key_short")}
                  </button>
                  <button
                    className="ds-mini-btn danger"
                    onClick={async () => {
                      await invoke("rotate_group_key", { groupId: activeGroup.id });
                      await refreshGroups(activeGroup.id);
                      notify(lang === "en" ? "Group key rotated" : "Grup anahtarı yenilendi");
                    }}
                    title={tr("rotate_key")}
                  >
                    <RefreshCw size={12} />
                  </button>
                </div>
              </div>
            </>
          )}
        </header>

        {/* GÖRÜNÜM 1: ANA AKIŞ (TÜM ÜYE OLUNAN TWİT GRUPLARI + TAKİPLEŞME) */}
        {mainView === "feed" && (
          <>
            <nav className="feed-tabs">
              <button
                className={`feed-tab ${feedTab === "posts" ? "active" : ""}`}
                onClick={() => setFeedTab("posts")}
              >
                <MessageSquare size={15} /> {tr("tab_tweets")} ({allPostsAndBildiriler.length})
              </button>
              <button
                className={`feed-tab ${feedTab === "follows" ? "active" : ""}`}
                onClick={() => setFeedTab("follows")}
              >
                <Users size={15} /> {tr("tab_follows")} ({users.length})
              </button>
            </nav>

            {feedTab === "posts" && (
              <CommentThreadFeed
                lang={lang}
                heading={tr("all_groups_heading")}
                items={allPostsAndBildiriler}
                allComments={allComments}
                groupNames={groupNamesMap}
                showGroupBadge={true}
                groupsForComposer={groups.map((g) => ({ id: g.id, name: g.name }))}
                selectedComposerGroupId={composerGroupId || groups[0]?.id || ""}
                onSelectComposerGroup={setComposerGroupId}
                onOpenGroupModal={() => setModalOpen(true)}
                currentUserId={status?.node_id}
                currentUserName={status?.nickname ?? "Kullanıcı"}
                currentUserAvatar={me?.avatar_url}
                canComment={canComment}
                isPrivileged={isPrivileged}
                postKind={postKind}
                postTitle={postTitle}
                postContent={postContent}
                postImageUrl={postImageUrl}
                quotedPost={quotedPost}
                onQuotePost={setQuotedPost}
                onEditPost={handleEditPost}
                onComposerTyping={() => handleComposerTyping(composerGroupId || groups[0]?.id || "")}
                onChangeKind={setPostKind}
                onChangeTitle={setPostTitle}
                onChangeContent={setPostContent}
                onChangeImageUrl={setPostImageUrl}
                onPickImageFile={(file) => handleImageFile(file, setPostImageUrl)}
                onPublish={() => handlePublishToGroup(composerGroupId || groups[0]?.id || "")}
                onAddComment={handleAddComment}
                onReact={handleReact}
                onDelete={handleDeleteFeed}
                onOpenProfile={openUserProfile}
                renderAvatar={renderAvatarWithHover}
                formatTime={formatTime}
              />
            )}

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
                          <span><strong>{u.followers.length}</strong> {tr("followers")}</span>
                          <span><strong>{u.following.length}</strong> {tr("following")}</span>
                        </div>
                        <div className="btn-row">
                          <button className="btn-secondary" style={{ flex: 1 }} onClick={() => openUserProfile(u.node_id)}>
                            {tr("view_profile")}
                          </button>
                          {!isMe && (
                            <>
                              <button className="btn-secondary" onClick={() => openDmWith(u.node_id)} title={tr("send_dm_title")}>
                                <Mail size={14} />
                              </button>
                              <button
                                className={following ? "btn-secondary" : "btn-primary"}
                                onClick={() => handleToggleFollow(u.node_id)}
                              >
                                {following ? <UserCheck size={14} /> : <UserPlus size={14} />}
                                {following ? tr("following_btn") : tr("follow")}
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

        {/* GÖRÜNÜM 2: ÖZEL TWİT GRUBU AKIŞI + P2P SESLİ ODA */}
        {mainView === "group" && activeGroup && (
          <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
            <div className="voice-room-bar">
              <div className="voice-room-left">
                <div className="voice-room-title">
                  <Headphones size={15} />
                  <span>{tr("voice_room")}</span>
                  <span className="x-time">
                    ({(voiceState.rooms[activeGroup.id] ?? []).length} {tr("people_unit")})
                  </span>
                </div>
                <div className="voice-participants">
                  {(voiceState.rooms[activeGroup.id] ?? []).length === 0 ? (
                    <span className="x-time">{tr("voice_empty")}</span>
                  ) : (
                    (voiceState.rooms[activeGroup.id] ?? []).map((p) => {
                      const isSpeaking = Boolean(speakingPeers[p.node_id]) && !p.muted;
                      return (
                        <span
                          key={p.node_id}
                          className={`voice-user-pill ${isSpeaking ? "speaking" : ""}`}
                        >
                          <span className={`voice-av ${isSpeaking ? "speaking" : ""}`}>
                            {p.nickname.slice(0, 1).toUpperCase()}
                          </span>
                          <span>{p.nickname}</span>
                          {p.muted && <MicOff size={11} color="#fca5a5" />}
                          {p.deafened && <HeadphoneOff size={11} color="#fca5a5" />}
                        </span>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="voice-room-actions">
                {voiceState.active_group_id === activeGroup.id ? (
                  <>
                    {micBlockedByOs && (
                      <button
                        className="btn-secondary voice-btn-off"
                        onClick={() => invoke("open_windows_mic_settings").catch(() => {})}
                      >
                        {tr("voice_mic_perm_btn")}
                      </button>
                    )}
                    <button
                      className={`btn-secondary ${voiceState.muted ? "voice-btn-off" : ""}`}
                      onClick={handleToggleMute}
                    >
                      {voiceState.muted ? <MicOff size={14} /> : <Mic size={14} />}
                      {voiceState.muted ? tr("voice_muted") : tr("voice_mic")}
                    </button>
                    <button
                      className={`btn-secondary ${voiceState.deafened ? "voice-btn-off" : ""}`}
                      onClick={handleToggleDeafen}
                    >
                      {voiceState.deafened ? <HeadphoneOff size={14} /> : <Headphones size={14} />}
                    </button>
                    <button
                      className={`btn-secondary ${voiceLoopback ? "voice-btn-test-on" : ""}`}
                      onClick={() => setVoiceLoopback((v) => !v)}
                    >
                      {voiceLoopback ? tr("voice_test_on") : tr("voice_test")}
                    </button>
                    <button
                      className="btn-secondary"
                      onClick={() => {
                        refreshAudioDevices();
                        setVoiceSettingsOpen(true);
                      }}
                    >
                      <SlidersHorizontal size={14} /> {tr("voice_settings")}
                    </button>
                    <button className="voice-leave-btn" onClick={handleLeaveVoice}>
                      <PhoneOff size={14} /> {tr("voice_leave")}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="btn-secondary"
                      onClick={() => {
                        refreshAudioDevices();
                        setVoiceSettingsOpen(true);
                      }}
                      title={tr("voice_settings")}
                    >
                      <SlidersHorizontal size={14} />
                    </button>
                    <button className="btn-primary" onClick={() => handleJoinVoice(activeGroup.id)}>
                      <PhoneCall size={14} /> {tr("voice_join")}
                    </button>
                  </>
                )}
              </div>
            </div>

            <CommentThreadFeed
              lang={lang}
              heading={`# ${activeGroup.name}`}
              subtitleExtra={activeGroup.description || tr("group_only_subtitle")}
              items={activeGroupPosts}
              allComments={activeGroupComments}
              currentUserId={status?.node_id}
              currentUserName={status?.nickname ?? "Kullanıcı"}
              currentUserAvatar={me?.avatar_url}
              canComment={canComment}
              isPrivileged={isPrivileged}
              postKind={postKind}
              postTitle={postTitle}
              postContent={postContent}
              postImageUrl={postImageUrl}
              quotedPost={quotedPost}
              onQuotePost={setQuotedPost}
              onEditPost={handleEditPost}
              typingUsers={Object.values(typingByGroup[activeGroup.id] || {}).map((t) => `@${t.name}`)}
              onComposerTyping={() => handleComposerTyping(activeGroup.id)}
              onChangeKind={setPostKind}
              onChangeTitle={setPostTitle}
              onChangeContent={setPostContent}
              onChangeImageUrl={setPostImageUrl}
              onPickImageFile={(file) => handleImageFile(file, setPostImageUrl)}
              onPublish={() => handlePublishToGroup(activeGroup.id)}
              onAddComment={handleAddComment}
              onReact={handleReact}
              onDelete={handleDeleteFeed}
              onOpenProfile={openUserProfile}
              renderAvatar={renderAvatarWithHover}
              formatTime={formatTime}
            />
          </div>
        )}

        {/* GÖRÜNÜM 3: ÖZEL BİREBİR DM */}
        {mainView === "dm" && (
          <>
            <div className="dm-peer-bar">
              {users.filter((u) => u.node_id !== status?.node_id).length === 0 ? (
                <span className="x-time">{tr("dm_select_user")}</span>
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
                    placeholder={`${tr("dm_placeholder")} (@${dmPeerUser?.nickname ?? "User"})`}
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
                    <span className="x-time">Enter: {tr("send")} • E2EE</span>
                    <button className="btn-primary" onClick={handleSendDm}>
                      <Send size={14} /> {tr("send")}
                    </button>
                  </div>
                </section>

                <section className="x-feed">
                  {dmMessages.length === 0 ? (
                    <div className="empty-state">
                      <Mail size={34} />
                      <div>{tr("dm_empty")}</div>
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
                          <div className="x-text">{m.content}</div>
                        </div>
                      </article>
                    ))
                  )}
                </section>
              </>
            )}
          </>
        )}

        {/* GÖRÜNÜM 4: PROFİL SAYFASI (SADECE PROFİLDE SABİTLEME) */}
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
                    <div style={{ marginTop: 6, fontSize: 13.5, color: "#e4e4e7", maxWidth: 560 }}>
                      {profileUser.bio}
                    </div>
                  )}
                  <div className="yt-stats-bar">
                    <span><strong>{profileUser.followers.length}</strong> {tr("followers")}</span>
                    <span><strong>{profileUser.following.length}</strong> {tr("following")}</span>
                    <span><strong>{profilePosts.length}</strong> {tr("kind_tweet")}</span>
                  </div>
                </div>
              </div>

              {profileUser.node_id === status?.node_id ? (
                <button className="btn-primary" onClick={openCustomizeModal}>
                  <Pencil size={14} /> {tr("customize_profile")}
                </button>
              ) : (
                <div className="btn-row">
                  <button className="btn-secondary" onClick={() => openDmWith(profileUser.node_id)}>
                    <Mail size={14} /> {tr("send_dm_title")}
                  </button>
                  <button
                    className={me?.following.includes(profileUser.node_id) ? "btn-secondary" : "btn-primary"}
                    onClick={() => handleToggleFollow(profileUser.node_id)}
                  >
                    {me?.following.includes(profileUser.node_id) ? tr("following_btn") : tr("follow")}
                  </button>
                </div>
              )}
            </div>

            <section className="x-feed">
              <h3 style={{ margin: "6px 0 8px 0" }}>{tr("profile_tweets_title")} ({profilePosts.length})</h3>
              {profilePosts.length === 0 ? (
                <div style={{ color: "#71717a", fontSize: 13 }}>{tr("no_profile_tweets")}</div>
              ) : (
                profilePosts.map((item) => (
                  <article key={item.id} className={`x-post ${item.kind === "bildiri" ? "bildiri" : ""}`}>
                    <div className="x-post-body">
                      <div className="x-post-meta">
                        <strong>{item.author_name}</strong>
                        {item.group_id && groupNamesMap[item.group_id] && (
                          <span className="pin-badge">#{groupNamesMap[item.group_id]}</span>
                        )}
                        {item.kind === "bildiri" && <span className="bildiri-tag">{tr("bildiri_tag")}</span>}
                        {item.pinned && (
                          <span className="pin-badge">
                            <Pin size={10} /> {tr("pinned_badge")}
                          </span>
                        )}
                        <span className="x-time">• {formatTime(item.timestamp)}</span>
                      </div>
                      {item.title && <div style={{ fontWeight: 700, marginBottom: 4 }}>{item.title}</div>}
                      <div className="x-text">{item.content}</div>
                      {item.image_url && (
                        <img src={item.image_url} alt="Post media" className="post-media-img" />
                      )}
                      {isPrivileged && (
                        <div className="x-post-actions">
                          <button className="x-action-btn" onClick={() => handleTogglePin(item.id)}>
                            <Pin size={13} /> {item.pinned ? tr("unpin") : tr("pin_to_profile")}
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                ))
              )}
            </section>
          </div>
        )}

        {/* GÖRÜNÜM 5: ADMIN & AUTHORIZED DASHBOARD */}
        {mainView === "dashboard" && isPrivileged && (
          <section className="x-feed">
            <div className="stats-grid">
              <div className="stat-card">
                <span className="stat-value">{stats?.total_posts ?? 0}</span>
                <span className="stat-label">{tr("stat_tweets")}</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{stats?.total_comments ?? 0}</span>
                <span className="stat-label">{tr("stat_comments")}</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{stats?.total_bildiri ?? 0}</span>
                <span className="stat-label">{tr("stat_bildiri")}</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{stats?.total_users ?? 0}</span>
                <span className="stat-label">{tr("stat_users")}</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{stats?.total_groups ?? 0}</span>
                <span className="stat-label">{tr("stat_groups")}</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{stats?.total_audit_events ?? 0}</span>
                <span className="stat-label">{tr("stat_audits")}</span>
              </div>
            </div>

            <div className="card-box">
              <div className="card-label">{tr("recent_audits")}</div>
              {auditLogs.slice(0, 15).map((log) => (
                <div key={log.id} className="audit-row">
                  <div>
                    <strong>@{log.actor_name}</strong> • <span style={{ color: "#d4d4d8" }}>{formatAuditAction(log.action)}</span> — {formatAuditDetails(log.details)}
                  </div>
                  <span className="x-time">{formatTime(log.timestamp)}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* GÖRÜNÜM 6: ADMIN PANELİ */}
        {mainView === "admin" && isAdmin && (
          <section className="x-feed">
            <div className="card-box">
              <div className="card-label">{tr("admin_users_title")}</div>
              {users.map((u) => (
                <div key={u.node_id} className="card-box" style={{ background: "#0d0d10" }}>
                  <div className="sidebar-title-row">
                    <div>
                      <strong>@{u.nickname}</strong>{" "}
                      <span className="mono-small">({u.node_id.slice(0, 12)}...)</span>
                      {u.granted_by && (
                        <div className="x-time">
                          {lang === "en" ? "Granted by:" : "Yetkiyi veren:"} {u.granted_by}
                        </div>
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
                            title={lockedAdmin ? tr("admin_locked_hint") : ""}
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
                          {has ? "✓ " : ""}{lang === "en" ? p.en : p.tr}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="card-box">
              <div className="card-label">{tr("admin_audit_title")}</div>
              {auditLogs.map((log) => (
                <div key={log.id} className="audit-row">
                  <div>
                    <strong>@{log.actor_name}</strong> [{formatAuditAction(log.action)}] — {formatAuditDetails(log.details)}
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
              <strong>{tr("edit_profile_title")}</strong>
              <button className="x-action-btn" onClick={() => setProfileModalOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <div className="card-label">{tr("display_name_ph")}</div>
            <input
              className="input-dark"
              value={editNickname}
              onChange={(e) => setEditNickname(e.target.value)}
              placeholder={tr("display_name_ph")}
            />

            <div className="card-label">@handle</div>
            <input
              className="input-dark"
              value={editHandle}
              onChange={(e) => setEditHandle(e.target.value)}
              placeholder={tr("handle_ph")}
            />

            <div className="card-label">Bio</div>
            <textarea
              className="input-dark"
              rows={3}
              value={editBio}
              onChange={(e) => setEditBio(e.target.value)}
              placeholder={tr("bio_ph")}
            />

            <div className="card-label">Avatar</div>
            <input
              className="input-dark"
              value={editAvatar}
              onChange={(e) => setEditAvatar(e.target.value)}
              placeholder={tr("avatar_ph")}
            />
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handleImageFile(e.target.files?.[0], setEditAvatar)}
              style={{ fontSize: 12, color: "#94a3b8" }}
            />

            <div className="card-label">Banner</div>
            <input
              className="input-dark"
              value={editBanner}
              onChange={(e) => setEditBanner(e.target.value)}
              placeholder={tr("banner_ph")}
            />
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handleImageFile(e.target.files?.[0], setEditBanner)}
              style={{ fontSize: 12, color: "#94a3b8" }}
            />

            <button className="btn-primary" onClick={handleSaveProfile}>
              {tr("save_profile")}
            </button>
          </div>
        </div>
      )}

      {/* 2. CİHAZ ANAHTARLAMA MODALI */}
      {deviceModalOpen && (
        <div className="modal-backdrop" onClick={() => setDeviceModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="sidebar-title-row">
              <strong>{tr("device_modal_title")}</strong>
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
                {tr("device_tab_export")}
              </button>
              <button
                className={deviceTab === "import" ? "btn-primary" : "btn-secondary"}
                style={{ flex: 1 }}
                onClick={() => setDeviceTab("import")}
              >
                {tr("device_tab_import")}
              </button>
            </div>

            {deviceTab === "export" ? (
              <>
                <button className="btn-primary" onClick={handleGenerateDeviceCode}>
                  <Smartphone size={14} /> {tr("device_generate_btn")}
                </button>
                {pairingCodeOut && <div className="key-preview">{pairingCodeOut}</div>}
              </>
            ) : (
              <>
                <textarea
                  className="input-dark"
                  rows={4}
                  placeholder={tr("device_code_ph")}
                  value={pairingCodeIn}
                  onChange={(e) => setPairingCodeIn(e.target.value)}
                />
                <button className="btn-primary" onClick={handleLinkSecondDevice}>
                  {tr("device_link_btn")}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Twit Grubu Kur / Katıl Modalı */}
      {modalOpen && (
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="sidebar-title-row">
              <strong>{modalTab === "create" ? "Yeni Özel Twit Grubu Kur" : "Davet Bileti ile Gruba Katıl"}</strong>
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
                {tr("group_tab_create")}
              </button>
              <button
                className={modalTab === "join" ? "btn-primary" : "btn-secondary"}
                style={{ flex: 1 }}
                onClick={() => setModalTab("join")}
              >
                {tr("group_tab_join")}
              </button>
            </div>
            {modalTab === "create" ? (
              <>
                <input
                  className="input-dark"
                  placeholder={tr("group_name_ph")}
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                />
                <div style={{ fontSize: 12, color: "#71717a" }}>
                  {tr("group_create_hint")}
                </div>
                <button className="btn-primary" onClick={handleCreateGroup}>
                  {tr("group_create_btn")}
                </button>
              </>
            ) : (
              <>
                <textarea
                  className="input-dark"
                  rows={4}
                  placeholder={tr("group_ticket_ph")}
                  value={ticketInput}
                  onChange={(e) => setTicketInput(e.target.value)}
                />
                <button className="btn-primary" onClick={handleJoinGroup}>
                  {tr("group_join_btn")}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {updateModalOpen && (
        <div className="modal-backdrop" onClick={() => !updateInstalling && setUpdateModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="sidebar-title-row">
              <strong style={{ fontSize: 16 }}>{tr("update_modal_title")}</strong>
              {!updateInstalling && (
                <button className="x-action-btn" onClick={() => setUpdateModalOpen(false)}>
                  <X size={16} />
                </button>
              )}
            </div>

            {updateChecking ? (
              <div style={{ fontSize: 13, color: "#a1a1aa", padding: "12px 0" }}>
                {tr("update_checking")}
              </div>
            ) : updateError ? (
              <div className="update-error-box">{updateError}</div>
            ) : updateInfo ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div className="update-meta-grid">
                  <div>
                    <div className="x-time">{tr("update_current")}</div>
                    <strong style={{ fontSize: 13 }}>
                      v{updateInfo.current_version} ({updateInfo.current_commit})
                    </strong>
                  </div>
                  <div>
                    <div className="x-time">{tr("update_latest")}</div>
                    <strong style={{ fontSize: 13 }}>
                      v{updateInfo.latest_version}
                      {updateInfo.latest_commit ? ` (${updateInfo.latest_commit})` : ""}
                    </strong>
                  </div>
                </div>

                <div style={{ fontSize: 13, color: "#d4d4d8", display: "flex", alignItems: "center", gap: 6 }}>
                  {updateInfo.has_update ? (
                    <Download size={14} />
                  ) : (
                    <CheckCircle2 size={14} />
                  )}
                  <span>{updateInfo.status_message}</span>
                </div>

                {updateInfo.release_notes && (
                  <div className="update-notes-box">
                    <div className="x-time" style={{ marginBottom: 4 }}>{tr("update_notes")}</div>
                    <div>{updateInfo.release_notes}</div>
                  </div>
                )}

                {updateInfo.sha256 && (
                  <div className="x-time" style={{ fontFamily: "monospace", fontSize: 11, wordBreak: "break-all" }}>
                    SHA-256: {updateInfo.sha256.slice(0, 24)}...
                    {updateInfo.size_bytes > 0 && ` • ${(updateInfo.size_bytes / (1024 * 1024)).toFixed(1)} MB`}
                  </div>
                )}

                {updateInfo.is_dev_build && (
                  <div className="x-time" style={{ color: "#a1a1aa" }}>
                    {tr("update_dev_note")}
                  </div>
                )}

                {updateProgress && (
                  <div className="update-progress-wrap">
                    <div className="update-progress-head">
                      <span>
                        {updateProgress.stage === "downloading" && tr("update_downloading")}
                        {updateProgress.stage === "verifying" && tr("update_verifying")}
                        {updateProgress.stage === "installing" && tr("update_installing")}
                      </span>
                      <span>
                        %{updateProgress.percent}
                        {updateProgress.total > 0 &&
                          ` (${(updateProgress.downloaded / (1024 * 1024)).toFixed(1)} / ${(updateProgress.total / (1024 * 1024)).toFixed(1)} MB)`}
                      </span>
                    </div>
                    <div className="update-progress-bar">
                      <div className="update-progress-fill" style={{ width: `${updateProgress.percent}%` }} />
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            <div className="btn-row" style={{ marginTop: 6 }}>
              <button
                className="btn-secondary"
                disabled={updateChecking || updateInstalling}
                onClick={() => handleCheckUpdate(false)}
              >
                <RefreshCw size={13} /> {tr("update_recheck")}
              </button>
              {updateInfo?.has_update && updateInfo.download_url && (
                <button
                  className="btn-primary"
                  style={{ flex: 1 }}
                  disabled={updateInstalling || updateChecking}
                  onClick={handleInstallUpdate}
                >
                  <Download size={14} />{" "}
                  {updateInstalling ? tr("update_installing_btn") : tr("update_install_now")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Grup Üyeleri & Yönetimi Modalı */}
      {groupManageOpen && activeGroup && (
        <div className="modal-backdrop" onClick={() => setGroupManageOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="sidebar-title-row">
              <strong style={{ fontSize: 16 }}># {activeGroup.name} — {tr("members_manage")}</strong>
              <button className="x-action-btn" onClick={() => setGroupManageOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="x-time">{tr("group_manage_members")} ({groupMembers.length})</div>
              <div className="member-list-box">
                {groupMembers.map((m) => (
                  <div key={m.node_id} className="member-row">
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className={`presence-dot ${m.online ? "online" : ""}`} />
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>
                          {m.nickname} {m.is_me ? tr("you_tag") : ""}
                        </div>
                        <div className="x-time">{m.online ? tr("online_word") : tr("offline_word")}</div>
                      </div>
                    </div>
                    {!m.is_me && (
                      <button
                        className="ds-mini-btn danger"
                        onClick={() => handleKickMember(m.node_id)}
                      >
                        <UserMinus size={12} /> {tr("kick_member")}
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="ds-dropdown-sep" />
              <div className="x-time">{tr("group_name_desc")}</div>
              <input
                className="input-dark"
                placeholder={tr("group_name_ph")}
                value={editGroupName}
                onChange={(e) => setEditGroupName(e.target.value)}
              />
              <input
                className="input-dark"
                placeholder={tr("group_desc_ph")}
                value={editGroupDesc}
                onChange={(e) => setEditGroupDesc(e.target.value)}
              />
              <div className="btn-row">
                <button className="btn-primary" style={{ flex: 1 }} onClick={handleSaveGroupInfo}>
                  {tr("save_changes")}
                </button>
                <button className="btn-secondary" style={{ color: "#fca5a5" }} onClick={handleLeaveGroup}>
                  <LogOut size={13} /> {tr("leave_group")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sync Sunucusu (kordon-server) Modalı */}
      {syncModalOpen && (
        <div className="modal-backdrop" onClick={() => setSyncModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="sidebar-title-row">
              <strong style={{ fontSize: 16 }}>{tr("sync_modal_title")}</strong>
              <button className="x-action-btn" onClick={() => setSyncModalOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div style={{ fontSize: 12.5, color: "#a1a1aa" }}>
              {tr("sync_modal_desc")}
            </div>
            <textarea
              className="input-dark"
              rows={4}
              placeholder='kordon-server JSON (e.g. {"id":"...","addrs":[...]})'
              value={syncServerInput}
              onChange={(e) => setSyncServerInput(e.target.value)}
            />
            <div className="btn-row">
              <button className="btn-secondary" onClick={handleSaveSyncServer}>
                {tr("save")}
              </button>
              <button className="btn-primary" style={{ flex: 1 }} disabled={syncing} onClick={handleSyncNow}>
                <RefreshCw size={13} /> {syncing ? tr("syncing") : tr("sync_now")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Depo & Temizlik Önerileri Modalı */}
      {storageModalOpen && (
        <div className="modal-backdrop" onClick={() => setStorageModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="sidebar-title-row">
              <strong style={{ fontSize: 16 }}>{tr("storage_modal_title")}</strong>
              <button className="x-action-btn" onClick={() => setStorageModalOpen(false)}>
                <X size={16} />
              </button>
            </div>

            {storageUsage && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div className="update-meta-grid">
                  <div>
                    <div className="x-time">{tr("storage_total")}</div>
                    <strong>{(storageUsage.total_bytes / 1024).toFixed(1)} KB</strong>
                  </div>
                  <div>
                    <div className="x-time">{tr("storage_tweets")} ({storageUsage.feed_item_count})</div>
                    <strong>{(storageUsage.feed_bytes / 1024).toFixed(1)} KB</strong>
                  </div>
                  <div>
                    <div className="x-time">{tr("storage_dms")} ({storageUsage.dm_file_count})</div>
                    <strong>{(storageUsage.dms_bytes / 1024).toFixed(1)} KB</strong>
                  </div>
                  <div>
                    <div className="x-time">{tr("storage_audits")}</div>
                    <strong>{(storageUsage.audit_bytes / 1024).toFixed(1)} KB</strong>
                  </div>
                </div>

                <div className="update-notes-box">
                  <div className="x-time" style={{ marginBottom: 4 }}>{tr("storage_suggestions")}</div>
                  {storageUsage.suggestions.map((s, i) => (
                    <div key={i} style={{ fontSize: 12.5 }}>• {s}</div>
                  ))}
                </div>

                <div className="btn-row" style={{ flexWrap: "wrap" }}>
                  <button className="btn-secondary" onClick={() => handleCleanupStorage("dms")}>
                    {tr("cleanup_dms")}
                  </button>
                  <button className="btn-secondary" onClick={() => handleCleanupStorage("old_feed")}>
                    {tr("cleanup_old_feed")}
                  </button>
                  <button className="btn-secondary" onClick={() => handleCleanupStorage("audit")}>
                    {tr("cleanup_audit")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Kalıcı Alt Ses Kontrol Çubuğu (Discord Tarzı — Sekme Değiştirsen Bile Bağlı Kalır) */}
      {voiceState.active_group_id && (
        <div className="voice-dock">
          <button
            className="voice-dock-info"
            onClick={() => {
              setActiveGroupId(voiceState.active_group_id);
              setMainView("group");
            }}
          >
            <span className="presence-dot online" />
            <span>
              {tr("voice_connected")} •{" "}
              <strong>
                #{groupNamesMap[voiceState.active_group_id] ?? "Group"}
              </strong>
            </span>
          </button>
          <div className="voice-dock-controls">
            <button
              className={`voice-dock-btn ${voiceState.muted ? "off" : ""}`}
              onClick={handleToggleMute}
              title={voiceState.muted ? "Mikrofonu Aç" : "Mikrofonu Kapat"}
            >
              {voiceState.muted ? <MicOff size={14} /> : <Mic size={14} />}
            </button>
            <button
              className={`voice-dock-btn ${voiceState.deafened ? "off" : ""}`}
              onClick={handleToggleDeafen}
              title={voiceState.deafened ? "Kulaklığı Aç" : "Sağırlaştır"}
            >
              {voiceState.deafened ? <HeadphoneOff size={14} /> : <Headphones size={14} />}
            </button>
            <button
              className="voice-dock-btn"
              onClick={() => {
                refreshAudioDevices();
                setVoiceSettingsOpen(true);
              }}
              title="Ses Ayarları"
            >
              <SlidersHorizontal size={14} />
            </button>
            <button
              className="voice-dock-btn leave"
              onClick={handleLeaveVoice}
              title="Sesli Odadan Ayrıl"
            >
              <PhoneOff size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Discord Tarzı Ses Ayarları Modalı */}
      {voiceSettingsOpen && (
        <div className="modal-backdrop" onClick={() => { setCapturingPttKey(false); setVoiceSettingsOpen(false); }}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="sidebar-title-row">
              <strong style={{ fontSize: 16 }}>{tr("voice_settings_title")}</strong>
              <button className="x-action-btn" onClick={() => { setCapturingPttKey(false); setVoiceSettingsOpen(false); }}>
                <X size={16} />
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <div className="x-time" style={{ marginBottom: 4 }}>{tr("voice_mic_device")}</div>
                <div className="btn-row">
                  <select
                    className="input-dark"
                    style={{ flex: 1 }}
                    value={selectedMicId}
                    onChange={(e) => handleSelectMicDevice(e.target.value)}
                  >
                    <option value="">{tr("voice_default_mic")}</option>
                    {audioInputs.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                  <button className="btn-secondary" onClick={refreshAudioDevices}>
                    <RefreshCw size={13} />
                  </button>
                </div>
              </div>

              <div>
                <div className="sidebar-title-row" style={{ marginBottom: 4 }}>
                  <span className="x-time">{tr("voice_live_level")}</span>
                  <span className="x-time">{pttMode ? (pttActive ? tr("voice_talking_ptt") : `${tr("voice_ptt_label")}: ${pttKey}`) : `${tr("voice_threshold_label")}: ${Math.round(vadThreshold * 1000)}`}</span>
                </div>
                <div className="voice-meter-track">
                  <div
                    className="voice-meter-fill"
                    style={{ width: `${Math.round(micLevel * 100)}%` }}
                  />
                  {!pttMode && (
                    <div
                      className="voice-meter-threshold"
                      style={{ left: `${Math.min(98, Math.round(vadThreshold * 500))}%` }}
                    />
                  )}
                </div>
              </div>

              <div>
                <div className="x-time" style={{ marginBottom: 4 }}>{tr("voice_mode_label")}</div>
                <div className="btn-row">
                  <button
                    className={!pttMode ? "btn-primary" : "btn-secondary"}
                    style={{ flex: 1 }}
                    onClick={() => setPttMode(false)}
                  >
                    {tr("voice_mode_vad")}
                  </button>
                  <button
                    className={pttMode ? "btn-primary" : "btn-secondary"}
                    style={{ flex: 1 }}
                    onClick={() => setPttMode(true)}
                  >
                    {tr("voice_mode_ptt")}
                  </button>
                </div>
              </div>

              {pttMode ? (
                <div className="sidebar-title-row">
                  <span style={{ fontSize: 12.5, color: "#d4d4d8" }}>{tr("voice_ptt_key_label")}: <strong>{pttKey}</strong></span>
                  <button
                    className={capturingPttKey ? "btn-primary" : "btn-secondary"}
                    onClick={() => setCapturingPttKey(true)}
                  >
                    {capturingPttKey ? tr("voice_press_any_key") : tr("voice_bind_key")}
                  </button>
                </div>
              ) : (
                <div>
                  <div className="sidebar-title-row">
                    <span className="x-time">{tr("voice_vad_sensitivity")}</span>
                    <span className="x-time">{Math.round(vadThreshold * 1000)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.004}
                    max={0.07}
                    step={0.002}
                    value={vadThreshold}
                    onChange={(e) => setVadThreshold(Number(e.target.value))}
                    className="voice-slider"
                  />
                </div>
              )}

              <div className="update-meta-grid">
                <div>
                  <div className="sidebar-title-row">
                    <span className="x-time">{tr("voice_input_gain")}</span>
                    <span className="x-time">%{Math.round(inputGain * 100)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={inputGain}
                    onChange={(e) => setInputGain(Number(e.target.value))}
                    className="voice-slider"
                  />
                </div>
                <div>
                  <div className="sidebar-title-row">
                    <span className="x-time">{tr("voice_master_vol")}</span>
                    <span className="x-time">%{Math.round(masterVolume * 100)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2.0}
                    step={0.05}
                    value={masterVolume}
                    onChange={(e) => setMasterVolume(Number(e.target.value))}
                    className="voice-slider"
                  />
                </div>
              </div>

              {voiceState.active_group_id && (voiceState.rooms[voiceState.active_group_id] ?? []).filter((p) => p.node_id !== status?.node_id).length > 0 && (
                <div>
                  <div className="x-time" style={{ marginBottom: 6 }}>{tr("voice_peer_vols")}</div>
                  <div className="member-list-box">
                    {(voiceState.rooms[voiceState.active_group_id] ?? [])
                      .filter((p) => p.node_id !== status?.node_id)
                      .map((p) => {
                        const vol = peerVolumes[p.node_id] ?? 1.0;
                        return (
                          <div key={p.node_id} className="member-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
                            <div className="sidebar-title-row">
                              <strong style={{ fontSize: 12.5 }}>{p.nickname}</strong>
                              <span className="x-time">%{Math.round(vol * 100)}</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={2.0}
                              step={0.05}
                              value={vol}
                              onChange={(e) => handleSetPeerVolume(p.node_id, Number(e.target.value))}
                              className="voice-slider"
                            />
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

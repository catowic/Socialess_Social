import React, { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Compass,
  Video,
  MessageSquare,
  Users,
  Hash,
  Mail,
  Plus,
  LayoutDashboard,
  UserCog,
  KeyRound,
  Copy,
  RefreshCw,
  Eye,
  EyeOff,
  Smartphone,
  Pencil,
  FolderLock,
  Sparkles,
  User,
} from "lucide-react";

export interface SidebarGroup {
  id: string;
  name: string;
  key_hex: string;
}

export interface SidebarUser {
  node_id: string;
  nickname: string;
  handle?: string;
  role: string;
  avatar_url?: string;
  followers: string[];
  following: string[];
}

export interface DashboardSidebarProps {
  nickname: string;
  role: string;
  online: boolean;
  avatarUrl?: string;
  followersCount: number;
  followingCount: number;
  personalKeyHex: string;
  depoPath: string;
  mainView: "feed" | "group" | "dashboard" | "admin" | "profile" | "dm";
  feedTab: "videos" | "posts" | "follows";
  videosCount: number;
  postsCount: number;
  usersCount: number;
  groups: SidebarGroup[];
  activeGroupId: string | null;
  activeGroup: SidebarGroup | null;
  dmUsers: SidebarUser[];
  dmPeerId: string | null;
  isPrivileged: boolean;
  isAdmin: boolean;
  onSelectFeed: (tab: "videos" | "posts" | "follows") => void;
  onSelectGroup: (groupId: string) => void;
  onOpenGroupModal: () => void;
  onSelectDm: (peerId: string) => void;
  onTriggerBotPost: () => void;
  onSelectView: (view: "dashboard" | "admin") => void;
  onOpenProfile: () => void;
  onOpenCustomize: () => void;
  onOpenDeviceModal: () => void;
  onCopyPersonalKey: () => void;
  onRotatePersonalKey: () => void;
  onCopyInvite: () => void;
  onCopyGroupKey: () => void;
  onRotateGroupKey: () => void;
}

function AccordionSection({
  icon: Icon,
  label,
  badge,
  defaultOpen = true,
  active = false,
  onLabelClick,
  children,
}: {
  icon: React.ElementType;
  label: string;
  badge?: number;
  defaultOpen?: boolean;
  active?: boolean;
  onLabelClick?: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="ds-node">
      <div
        className={`ds-item ${active ? "active" : ""}`}
        onClick={() => {
          if (onLabelClick) onLabelClick();
          setOpen((v) => !v);
        }}
      >
        <div className="ds-item-left">
          <Icon size={16} strokeWidth={1.6} className="ds-icon" />
          <span className="ds-item-text">{label}</span>
        </div>
        <div className="ds-item-right">
          {badge !== undefined && badge > 0 && (
            <span className="ds-badge">{badge}</span>
          )}
          <ChevronRight
            size={14}
            strokeWidth={2}
            className={`ds-chevron ${open ? "open" : ""}`}
          />
        </div>
      </div>

      <div className={`ds-collapse ${open ? "open" : ""}`}>
        <div className="ds-collapse-inner">
          <div className="ds-tree-line" />
          {children}
        </div>
      </div>
    </div>
  );
}

export function DashboardSidebar(props: DashboardSidebarProps) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [showPersonalKey, setShowPersonalKey] = useState(false);
  const [showGroupKey, setShowGroupKey] = useState(false);

  return (
    <aside className="ds-sidebar">
      {/* Üst Workspace / Profil Değiştirici */}
      <div className="ds-switcher-wrap">
        <button
          className="ds-switcher-btn"
          onClick={() => setSwitcherOpen((v) => !v)}
          type="button"
        >
          <div className="ds-switcher-left">
            <div className="ds-switcher-avatar">
              {props.avatarUrl ? (
                <img src={props.avatarUrl} alt={props.nickname} className="avatar-img" />
              ) : (
                (props.nickname || "K").slice(0, 1).toUpperCase()
              )}
            </div>
            <div className="ds-switcher-meta">
              <span className="ds-switcher-name">{props.nickname || "Kordon P2P"}</span>
              <span className="ds-switcher-sub">
                <span className={`ds-status-dot ${props.online ? "online" : ""}`} />
                {props.role.toUpperCase()} • {props.online ? "Çevrimiçi" : "Bağlanıyor"}
              </span>
            </div>
          </div>
          <ChevronDown
            size={15}
            strokeWidth={1.6}
            className={`ds-switcher-chev ${switcherOpen ? "open" : ""}`}
          />
        </button>

        {switcherOpen && (
          <>
            <div className="ds-backdrop" onClick={() => setSwitcherOpen(false)} />
            <div className="ds-dropdown">
              <div className="ds-dropdown-stats">
                <span><strong>{props.followersCount}</strong> Takipçi</span>
                <span><strong>{props.followingCount}</strong> Takip</span>
              </div>
              <div className="ds-dropdown-sep" />
              <button
                className="ds-dropdown-item"
                onClick={() => {
                  setSwitcherOpen(false);
                  props.onOpenProfile();
                }}
              >
                <User size={14} /> Profilimi Gör
              </button>
              <button
                className="ds-dropdown-item"
                onClick={() => {
                  setSwitcherOpen(false);
                  props.onOpenCustomize();
                }}
              >
                <Pencil size={14} /> Profili Özelleştir
              </button>
              <button
                className="ds-dropdown-item"
                onClick={() => {
                  setSwitcherOpen(false);
                  props.onOpenDeviceModal();
                }}
              >
                <Smartphone size={14} /> 2. Cihaz Anahtarlama
              </button>
            </div>
          </>
        )}
      </div>

      {/* Kaydırılabilir Menü Grupları */}
      <div className="ds-scroll">
        {/* Grup 1: Ana Akış */}
        <div className="ds-section">
          <div className="ds-section-heading">Keşfet</div>
          <AccordionSection
            icon={Compass}
            label="Ana Akış"
            defaultOpen={true}
            active={props.mainView === "feed"}
          >
            <button
              className={`ds-item ds-child ${props.mainView === "feed" && props.feedTab === "posts" ? "active" : ""}`}
              onClick={() => props.onSelectFeed("posts")}
            >
              <div className="ds-item-left">
                <MessageSquare size={14} strokeWidth={1.6} className="ds-icon" />
                <span className="ds-item-text">Postlar & Bildiriler</span>
              </div>
              {props.postsCount > 0 && <span className="ds-badge">{props.postsCount}</span>}
            </button>
            <button
              className={`ds-item ds-child ${props.mainView === "feed" && props.feedTab === "videos" ? "active" : ""}`}
              onClick={() => props.onSelectFeed("videos")}
            >
              <div className="ds-item-left">
                <Video size={14} strokeWidth={1.6} className="ds-icon" />
                <span className="ds-item-text">Videolar</span>
              </div>
              {props.videosCount > 0 && <span className="ds-badge">{props.videosCount}</span>}
            </button>
            <button
              className={`ds-item ds-child ${props.mainView === "feed" && props.feedTab === "follows" ? "active" : ""}`}
              onClick={() => props.onSelectFeed("follows")}
            >
              <div className="ds-item-left">
                <Users size={14} strokeWidth={1.6} className="ds-icon" />
                <span className="ds-item-text">Takipleşme</span>
              </div>
              {props.usersCount > 0 && <span className="ds-badge">{props.usersCount}</span>}
            </button>
          </AccordionSection>
        </div>

        {/* Grup 2: İletişim (Gruplar & DM) */}
        <div className="ds-section">
          <div className="ds-section-heading">İletişim</div>

          <AccordionSection
            icon={Hash}
            label="Şifreli Gruplar"
            badge={props.groups.length || undefined}
            defaultOpen={true}
            active={props.mainView === "group"}
          >
            {props.groups.map((g) => (
              <button
                key={g.id}
                className={`ds-item ds-child ${props.mainView === "group" && props.activeGroupId === g.id ? "active" : ""}`}
                onClick={() => props.onSelectGroup(g.id)}
              >
                <div className="ds-item-left">
                  <Hash size={14} strokeWidth={1.6} className="ds-icon" />
                  <span className="ds-item-text">{g.name}</span>
                </div>
              </button>
            ))}
            <button className="ds-item ds-child ds-muted" onClick={props.onOpenGroupModal}>
              <div className="ds-item-left">
                <Plus size={14} strokeWidth={1.6} className="ds-icon" />
                <span className="ds-item-text">Grup Kur / Katıl</span>
              </div>
            </button>
          </AccordionSection>

          <AccordionSection
            icon={Mail}
            label="Özel Mesajlar (DM)"
            badge={props.dmUsers.length || undefined}
            defaultOpen={true}
            active={props.mainView === "dm"}
          >
            {props.dmUsers.length === 0 ? (
              <div className="ds-empty-child">Henüz kullanıcı yok</div>
            ) : (
              props.dmUsers.map((u) => (
                <button
                  key={u.node_id}
                  className={`ds-item ds-child ${props.mainView === "dm" && props.dmPeerId === u.node_id ? "active" : ""}`}
                  onClick={() => props.onSelectDm(u.node_id)}
                >
                  <div className="ds-item-left">
                    <span className="ds-mini-at">@</span>
                    <span className="ds-item-text">{u.nickname}</span>
                  </div>
                </button>
              ))
            )}
            <button className="ds-item ds-child ds-muted" onClick={props.onTriggerBotPost}>
              <div className="ds-item-left">
                <Sparkles size={14} strokeWidth={1.6} className="ds-icon" />
                <span className="ds-item-text">Bot Test Gönderisi</span>
              </div>
            </button>
          </AccordionSection>
        </div>

        {/* Grup 3: Yönetim (Admin / Authorized) */}
        {props.isPrivileged && (
          <div className="ds-section">
            <div className="ds-section-heading">Yönetim</div>
            <button
              className={`ds-item ${props.mainView === "dashboard" ? "active" : ""}`}
              onClick={() => props.onSelectView("dashboard")}
            >
              <div className="ds-item-left">
                <LayoutDashboard size={16} strokeWidth={1.6} className="ds-icon" />
                <span className="ds-item-text">Dashboard</span>
              </div>
            </button>
            {props.isAdmin && (
              <button
                className={`ds-item ${props.mainView === "admin" ? "active" : ""}`}
                onClick={() => props.onSelectView("admin")}
              >
                <div className="ds-item-left">
                  <UserCog size={16} strokeWidth={1.6} className="ds-icon" />
                  <span className="ds-item-text">Admin Paneli</span>
                </div>
              </button>
            )}
          </div>
        )}

        {/* Grup 4: Anahtarlar & Güvenlik */}
        <div className="ds-section">
          <div className="ds-section-heading">Güvenlik</div>

          <button className="ds-item" onClick={() => setKeyOpen((v) => !v)}>
            <div className="ds-item-left">
              <KeyRound size={16} strokeWidth={1.6} className="ds-icon" />
              <span className="ds-item-text">Kişisel Anahtarım</span>
            </div>
            <ChevronRight
              size={14}
              strokeWidth={2}
              className={`ds-chevron ${keyOpen ? "open" : ""}`}
            />
          </button>

          <div className={`ds-collapse ${keyOpen ? "open" : ""}`}>
            <div className="ds-collapse-inner">
              <div className="ds-key-panel">
                <div className="ds-key-box">
                  {showPersonalKey
                    ? props.personalKeyHex || "..."
                    : "••••••••••••••••••••••••••••"}
                </div>
                <div className="ds-key-actions">
                  <button
                    className="ds-mini-btn"
                    onClick={() => setShowPersonalKey((v) => !v)}
                    title={showPersonalKey ? "Gizle" : "Göster"}
                  >
                    {showPersonalKey ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                  <button className="ds-mini-btn primary" onClick={props.onCopyPersonalKey}>
                    <Copy size={12} /> Kopyala
                  </button>
                  <button
                    className="ds-mini-btn danger"
                    onClick={props.onRotatePersonalKey}
                    title="Acil Durum: Anahtarı Değiştir"
                  >
                    <RefreshCw size={12} />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <button className="ds-item" onClick={props.onOpenDeviceModal}>
            <div className="ds-item-left">
              <Smartphone size={16} strokeWidth={1.6} className="ds-icon" />
              <span className="ds-item-text">2. Cihaz Anahtarlama</span>
            </div>
          </button>

          {props.mainView === "group" && props.activeGroup && (
            <div className="ds-key-panel" style={{ marginTop: 6 }}>
              <div className="ds-panel-label">
                <span>Grup Anahtarı</span>
                <button
                  className="ds-mini-btn"
                  onClick={() => setShowGroupKey((v) => !v)}
                >
                  {showGroupKey ? <EyeOff size={11} /> : <Eye size={11} />}
                </button>
              </div>
              <div className="ds-key-box">
                {showGroupKey
                  ? props.activeGroup.key_hex
                  : "••••••••••••••••••••••••••••"}
              </div>
              <button className="ds-mini-btn primary" style={{ width: "100%" }} onClick={props.onCopyInvite}>
                <Copy size={12} /> Davet Bileti Kopyala
              </button>
              <div className="ds-key-actions">
                <button className="ds-mini-btn" onClick={props.onCopyGroupKey}>
                  <KeyRound size={12} /> Anahtar
                </button>
                <button className="ds-mini-btn danger" onClick={props.onRotateGroupKey} title="Anahtarı Yenile">
                  <RefreshCw size={12} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Alt Sabit Bölüm */}
      <div className="ds-footer">
        <button className="ds-item" onClick={props.onOpenCustomize}>
          <div className="ds-item-left">
            <Pencil size={15} strokeWidth={1.6} className="ds-icon" />
            <span className="ds-item-text">Profil Ayarları</span>
          </div>
        </button>
        <div className="ds-depo-line" title={props.depoPath}>
          <FolderLock size={13} />
          <span className="ds-depo-path">{props.depoPath}</span>
        </div>
      </div>
    </aside>
  );
}

import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  User, Download, Trash2,
  Save, Lock, FileText,
  AlertTriangle, CheckCircle2, Loader2, LogOut,
  Link2, ChevronRight, X, Settings, Brain,
} from 'lucide-react';
import { useAuth, supabase } from '../lib/supabase';
import { ActivityTab } from '../components/account/ActivityTab';
import { ChatGPTLoreMigration } from '../components/account/ChatGPTLoreMigration';
import { GuestExperienceCard } from '../components/guest/GuestExperienceCard';
import { useGuest } from '../contexts/GuestContext';
import { LANDING_PATH } from '../lib/authReturnPath';
import { SubscriptionManagement } from '../components/subscription/SubscriptionManagement';
import { IntegrationsStack } from '../features/integrations/IntegrationsStack';
import { LivingMemoryPanel } from '../components/discovery/LivingMemoryPanel';
import { RepairDuplicatesPanel } from '../components/account/RepairDuplicatesPanel';
import { FixImportDatesPanel } from '../components/account/FixImportDatesPanel';
import { UserAvatarButton } from '../components/UserAvatarButton';
import { resolveAccountTab, type AccountTab } from '../lib/accountTabs';
import { useAccountAuthority } from '../hooks/useAccountAuthority';
import {
  canAccessAdmin,
  displayRoleLabel,
  displayFounderSubline,
  displayDeveloperSubline,
  isFounderFromAuthority,
} from '../middleware/roleGuard';
import {
  fetchUserProfile,
  updateUserProfile,
  fetchActivityLogs,
  fetchStorageUsage,
  exportUserData,
  deleteUserAccount,
  changePassword,
  type ActivityLog,
  type StorageUsage,
} from '../api/user';

type Tab = AccountTab;

function getDisplayEmail(user: any): string {
  return user?.email?.trim()
    || user?.user_metadata?.email?.trim()
    || user?.identities?.[0]?.identity_data?.email?.trim()
    || '';
}

function getAvatarInitial(name: string, email: string): string {
  const n = name || email || '?';
  return n.charAt(0).toUpperCase();
}

// ── Nav item ──────────────────────────────────────────────────────────────────

function NavItem({
  label, icon: Icon, active, onClick,
}: {
  id?: Tab; label: string; icon: any; active: boolean; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all text-left ${
        active
          ? 'bg-primary/15 text-primary border border-primary/25'
          : 'text-white/50 hover:text-white/80 hover:bg-white/[0.05]'
      }`}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span>{label}</span>
      {active && <ChevronRight className="h-3.5 w-3.5 ml-auto opacity-50" />}
    </button>
  );
}

// ── Section card ──────────────────────────────────────────────────────────────

function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-white/10 bg-black/30">
      {title && (
        <div className="px-5 pt-5 pb-3 border-b border-white/8">
          <p className="text-sm font-semibold text-white/60 uppercase tracking-wider">{title}</p>
        </div>
      )}
      <div className="p-5">{children}</div>
    </div>
  );
}

function LinkRow({ label, hint, onClick }: { label: string; hint: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/[0.05]"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-white">{label}</span>
        <span className="block text-xs text-white/50">{hint}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-white/40" aria-hidden="true" />
    </button>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function AccountCenter() {
  const { user } = useAuth();
  const { isGuest, endGuestSession } = useGuest();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const displayEmail = getDisplayEmail(user);
  const { authority } = useAccountAuthority();
  const roleBadge = displayRoleLabel(authority);
  const userIsAdmin = canAccessAdmin(authority);
  const userIsFounder = isFounderFromAuthority(authority);
  const founderSubline = displayFounderSubline(authority);
  const developerSubline = displayDeveloperSubline(authority);

  const [activeTab, setActiveTab] = useState<Tab>(() => resolveAccountTab(searchParams.get('tab')));
  // Legacy ?tab= values (subscription/integrations/privacy/activity/data)
  // resolve onto the three current tabs; rewrite the URL so refresh/share
  // show the canonical tab. See lib/accountTabs.ts.
  useEffect(() => {
    const requested = searchParams.get('tab');
    const resolved = resolveAccountTab(requested);
    if (requested !== resolved) {
      setActiveTab(resolved);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', resolved);
        return next;
      }, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Keep ?tab= in sync so refresh/back/share land on the same tab.
  const selectTab = (tab: Tab) => {
    setActiveTab(tab);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', tab);
      return next;
    }, { replace: true });
  };
  const [loading, setLoading]   = useState(true);
  const [saving, setSaving]     = useState(false);
  const [error, setError]       = useState<string | null>(null);
  const [success, setSuccess]   = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showPasswordForm, setShowPasswordForm]   = useState(false);
  const [changingPassword, setChangingPassword]   = useState(false);
  const [linkingProvider, setLinkingProvider]     = useState(false);
  const [newPassword, setNewPassword]             = useState('');

  const [profile, setProfile] = useState({
    name: user?.user_metadata?.full_name || '',
    username: user?.user_metadata?.username || '',
    bio: user?.user_metadata?.bio || '',
    avatar: user?.user_metadata?.custom_avatar_url || user?.user_metadata?.avatar_url || '',
    phone: user?.user_metadata?.phone || '',
  });

  const [activityLogs, setActivityLogs]   = useState<ActivityLog[]>([]);
  const [storageUsage, setStorageUsage]   = useState<StorageUsage | null>(null);

  const notify = (msg: string, type: 'success' | 'error' = 'success') => {
    if (type === 'success') { setSuccess(msg); setTimeout(() => setSuccess(null), 3000); }
    else setError(msg);
  };

  useEffect(() => {
    if (user && !isGuest) {
      setLoading(true);
      Promise.all([
        fetchUserProfile().catch(() => null),
        fetchActivityLogs().catch(() => null),
        fetchStorageUsage().catch(() => null),
      ]).then(([profileData, activityData, storageData]) => {
        if (profileData) setProfile(p => ({ ...p, name: profileData.name || '', username: profileData.username || '', bio: profileData.bio || '', avatar: profileData.avatar_url || p.avatar, phone: profileData.phone || '' }));
        if (activityData) setActivityLogs(activityData);
        if (storageData) setStorageUsage(storageData);
      }).catch(console.error).finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, [user, isGuest]);

  const handleSaveProfile = async () => {
    setSaving(true); setError(null); setSuccess(null);
    try {
      await updateUserProfile({ name: profile.name, username: profile.username.trim().replace(/^@/, ''), bio: profile.bio, phone: profile.phone });
      notify('Profile saved.');
      setIsEditing(false);
    } catch (e: any) { notify(e.message || 'Failed to save.', 'error'); }
    finally { setSaving(false); }
  };

  const handleChangePassword = async () => {
    if (!newPassword || newPassword.length < 8) { setError('Password must be at least 8 characters.'); return; }
    setChangingPassword(true); setError(null);
    try {
      await changePassword(newPassword);
      notify('Password changed.');
      setNewPassword(''); setShowPasswordForm(false);
    } catch (e: any) { notify(e.message || 'Failed to change password.', 'error'); }
    finally { setChangingPassword(false); }
  };

  const handleLinkGoogle = async () => {
    setLinkingProvider(true); setError(null);
    try {
      const { error } = await supabase.auth.linkIdentity({ provider: 'google', options: { redirectTo: `${window.location.origin}/account` } });
      if (error) throw error;
    } catch (e: any) { notify(e.message || 'Failed to link Google.', 'error'); setLinkingProvider(false); }
  };

  const handleExport = async (format: 'json' | 'csv') => {
    setSaving(true); setError(null);
    try {
      const blob = await exportUserData(format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `lorebook-export-${new Date().toISOString().split('T')[0]}.${format}`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
      notify(`Exported as ${format.toUpperCase()}.`);
    } catch (e: any) { notify(e.message || 'Export failed.', 'error'); }
    finally { setSaving(false); }
  };

  const handleDeleteAccount = async () => {
    if (!confirm('Delete your account permanently? This cannot be undone.')) return;
    setSaving(true); setError(null);
    try { await deleteUserAccount(); navigate(LANDING_PATH); }
    catch (e: any) { notify(e.message || 'Failed to delete account.', 'error'); setSaving(false); }
  };

  const handleLogout = async () => {
    if (user) await supabase.auth.signOut();
    if (isGuest) endGuestSession();
    navigate(LANDING_PATH);
  };

  // ── Guest view ────────────────────────────────────────────────────────────

  if (isGuest && !user) {
    return (
      <div className="min-h-screen bg-[#080510] text-white">
        <div className="relative z-10 max-w-lg mx-auto px-4 py-10 sm:py-14">
          <button
            onClick={() => navigate('/home')}
            className="text-white/35 hover:text-white text-sm mb-8 transition flex items-center gap-1"
          >
            ← Back to app
          </button>
          <div className="rounded-lg border border-white/10 bg-black/30 p-6 sm:p-8">
            <GuestExperienceCard variant="panel" onEndSession={handleLogout} />
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#080510] flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="h-6 w-6 animate-spin text-primary mx-auto mb-3" />
          <p className="text-white/40 text-sm">Loading account…</p>
        </div>
      </div>
    );
  }

  const tabs: { id: Tab; label: string; icon: any }[] = [
    { id: 'profile',   label: 'Profile',                  icon: User },
    { id: 'connected', label: 'Connected AIs & Imports',  icon: Link2 },
    { id: 'memory',    label: 'Memory & Data',            icon: Brain },
  ];

  const providers = (user.identities || []).map((i: any) => i.provider as string);
  const hasGoogle = providers.includes('google');

  // ── Authenticated layout ──────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-[#080510] text-white">
      <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-8 py-10">

        {/* Page header — back button + user identity + sign out */}
        <div className="flex flex-col gap-3 mb-8 sm:flex-row sm:items-center">
          {/* Back to app — visible button, not a text link */}
          <button
            type="button"
            onClick={() => navigate('/home')}
            className="inline-flex w-fit items-center gap-1.5 px-3 py-2 rounded-lg border border-white/15 bg-white/[0.05] hover:bg-white/10 hover:text-white text-white/60 text-sm font-medium transition"
          >
            ← App
          </button>

          {/* Avatar + name */}
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {(user?.user_metadata?.custom_avatar_url || profile.avatar || user?.user_metadata?.avatar_url) ? (
              <img
                src={user?.user_metadata?.custom_avatar_url || profile.avatar || user?.user_metadata?.avatar_url}
                alt=""
                className="w-9 h-9 rounded-lg border border-primary/20 object-cover select-none shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-lg bg-primary/15 border border-primary/20 flex items-center justify-center text-primary font-bold text-sm select-none shrink-0">
                {getAvatarInitial(profile.name, displayEmail)}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-white truncate">{profile.name || displayEmail}</span>
                {roleBadge === 'Owner' && (
                  <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25 shrink-0">
                    Owner
                  </span>
                )}
                {roleBadge === 'Admin' && (
                  <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/25 shrink-0">
                    Admin
                  </span>
                )}
                {roleBadge === 'Developer' && (
                  <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/25 shrink-0">
                    Developer
                  </span>
                )}
              </div>
              <p className="text-xs text-white/35 truncate">{displayEmail}</p>
              {founderSubline && (
                <p className="text-[10px] text-amber-400/80 mt-0.5">{founderSubline}</p>
              )}
              {developerSubline && (
                <p className="text-[10px] text-cyan-400/80 mt-0.5">{developerSubline}</p>
              )}
              {userIsFounder && !founderSubline && (
                <p className="text-[10px] text-amber-400/70 mt-0.5">Founder Account · Personal Production Data</p>
              )}
            </div>
          </div>

          {/* Sign out */}
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex w-fit items-center gap-1.5 px-3 py-2 rounded-lg border border-white/10 text-white/45 hover:text-white hover:border-white/20 text-xs font-medium transition sm:ml-auto"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>

        {/* Status banners */}
        {success && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/8 px-4 py-3 text-sm text-emerald-400">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {success}
          </div>
        )}
        {error && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/8 px-4 py-3 text-sm text-red-400">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {error}
            </div>
            <button type="button" onClick={() => setError(null)}><X className="h-4 w-4" /></button>
          </div>
        )}

        {/* Admin console entry — always show for owner/admin/developer */}
        {userIsAdmin && (
          <button
            type="button"
            data-testid="account-admin-console"
            onClick={() => navigate('/admin')}
            className="mb-6 flex w-full items-center gap-3 rounded-xl border-2 border-primary/50 bg-gradient-to-r from-primary/15 to-purple-600/15 px-4 py-3.5 text-left transition hover:border-primary hover:from-primary/25 hover:to-purple-600/25"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-primary/20">
              <Settings className="h-5 w-5 text-primary" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white">Admin Console</p>
              <p className="text-xs text-white/50">
                Users, logs, finance, chronicle, and platform tools
              </p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-primary" />
          </button>
        )}

        {/* Body: sidebar + content */}
        <div className="flex flex-col lg:flex-row gap-6">

          {/* Mobile: horizontal scrollable tab pills */}
          <nav className="lg:hidden flex gap-1 overflow-x-auto pb-1 -mx-4 px-4 scrollbar-none">
            {tabs.map(t => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectTab(t.id)}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap flex-shrink-0 transition-all ${
                    activeTab === t.id
                      ? 'bg-primary/15 text-primary border border-primary/25'
                      : 'text-white/45 hover:text-white/75 border border-white/8 bg-white/[0.03]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  {t.label}
                </button>
              );
            })}
          </nav>

          {/* Desktop: vertical sidebar */}
          <nav className="hidden lg:flex lg:w-48 flex-shrink-0 lg:flex-col gap-1">
            {tabs.map(t => (
              <NavItem key={t.id} {...t} active={activeTab === t.id} onClick={() => selectTab(t.id)} />
            ))}
          </nav>

          {/* Content */}
          <div className="flex-1 min-w-0 space-y-5">

            {loading ? (
              <div className="flex items-center justify-center py-20">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
              </div>
            ) : (

              <>
                {/* ── PROFILE ────────────────────────────────────────────── */}
                {activeTab === 'profile' && (
                  <div className="space-y-5">
                    <Section title="Basic Information">
                      <div className="space-y-4">
                        {/* Avatar — click to upload (writes custom_avatar_url) */}
                        <div className="flex items-center gap-3">
                          <UserAvatarButton
                            user={user}
                            size={56}
                            editable
                            onAvatarChange={(url) => { setProfile(p => ({ ...p, avatar: url })); notify('Photo updated.'); }}
                            onUploadError={(msg) => notify(msg, 'error')}
                          />
                          <div>
                            <p className="text-sm text-white/80">Profile photo</p>
                            <p className="text-xs text-white/35 mt-0.5">Click the photo to upload a new one.</p>
                          </div>
                        </div>

                        {/* Name */}
                        <div>
                          <label className="block text-xs text-white/40 mb-1.5">Display name</label>
                          {isEditing ? (
                            <input
                              type="text"
                              value={profile.name}
                              onChange={e => setProfile(p => ({ ...p, name: e.target.value }))}
                              placeholder="Your name"
                              className="w-full bg-white/[0.05] border border-white/12 rounded-lg px-3.5 py-2.5 text-sm text-white placeholder:text-white/25 focus:outline-none focus:border-primary/50"
                            />
                          ) : (
                            <p className="text-sm text-white">{profile.name || <span className="text-white/30">Not set</span>}</p>
                          )}
                        </div>

                        {/* Username — display handle only, not unique, not a login */}
                        <div>
                          <label className="block text-xs text-white/40 mb-1.5">Username</label>
                          {isEditing ? (
                            <input
                              type="text"
                              value={profile.username}
                              onChange={e => setProfile(p => ({ ...p, username: e.target.value }))}
                              placeholder="your-handle"
                              maxLength={30}
                              className="w-full bg-white/[0.05] border border-white/12 rounded-lg px-3.5 py-2.5 text-sm text-white placeholder:text-white/25 focus:outline-none focus:border-primary/50"
                            />
                          ) : (
                            <p className="text-sm text-white">{profile.username ? `@${profile.username}` : <span className="text-white/30">Not set</span>}</p>
                          )}
                          <p className="text-xs text-white/25 mt-0.5">A display handle. It is not unique and is never used to sign in.</p>
                        </div>

                        {/* Bio */}
                        <div>
                          <label className="block text-xs text-white/40 mb-1.5">Bio</label>
                          {isEditing ? (
                            <textarea
                              value={profile.bio}
                              onChange={e => setProfile(p => ({ ...p, bio: e.target.value }))}
                              placeholder="A line or two about you"
                              maxLength={500}
                              rows={3}
                              className="w-full bg-white/[0.05] border border-white/12 rounded-lg px-3.5 py-2.5 text-sm text-white placeholder:text-white/25 focus:outline-none focus:border-primary/50"
                            />
                          ) : (
                            <p className="text-sm text-white whitespace-pre-wrap">{profile.bio || <span className="text-white/30">Not set</span>}</p>
                          )}
                        </div>

                        {/* Email (read-only) */}
                        <div>
                          <label className="block text-xs text-white/40 mb-1.5">Email</label>
                          <p className="text-sm text-white/70">{displayEmail}</p>
                          <p className="text-xs text-white/25 mt-0.5">Email is managed by your auth provider</p>
                        </div>

                        {/* Phone */}
                        <div>
                          <label className="block text-xs text-white/40 mb-1.5">Phone</label>
                          {isEditing ? (
                            <input
                              type="tel"
                              value={profile.phone}
                              onChange={e => setProfile(p => ({ ...p, phone: e.target.value }))}
                              placeholder="+1 (555) 000-0000"
                              className="w-full bg-white/[0.05] border border-white/12 rounded-lg px-3.5 py-2.5 text-sm text-white placeholder:text-white/25 focus:outline-none focus:border-primary/50"
                            />
                          ) : (
                            <p className="text-sm text-white">{profile.phone || <span className="text-white/30">Not set</span>}</p>
                          )}
                          <p className="text-xs text-white/25 mt-0.5">Stored on your profile only — not used for sign-in or verification.</p>
                        </div>
                      </div>

                      <div className="flex gap-2 mt-5 pt-4 border-t border-white/8">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              onClick={handleSaveProfile}
                              disabled={saving}
                              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary hover:bg-primary/90 text-white text-sm font-medium transition disabled:opacity-50"
                            >
                              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                              Save
                            </button>
                            <button type="button" onClick={() => setIsEditing(false)} className="px-4 py-2 rounded-lg border border-white/15 text-white/50 text-sm hover:text-white transition">
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button type="button" onClick={() => setIsEditing(true)} className="flex items-center gap-1.5 px-4 py-2 rounded-lg border border-white/15 text-white/60 text-sm hover:text-white transition">
                            Edit profile
                          </button>
                        )}
                      </div>
                    </Section>

                    {/* Sign-in methods */}
                    <Section title="Sign-in Methods">
                      <div className="space-y-3">
                        {providers.map((p: string) => (
                          <div key={p} className="flex items-center justify-between">
                            <div className="flex items-center gap-2.5 text-sm">
                              {p === 'google'
                                ? <svg className="h-4 w-4" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" /><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" /><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" /><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" /></svg>
                                : <Lock className="h-4 w-4 text-white/40" />}
                              <span className="capitalize text-white/70">{p === 'email' ? 'Email / Magic link' : 'Google'}</span>
                            </div>
                            <span className="text-xs text-emerald-400 bg-emerald-400/10 border border-emerald-400/20 px-2 py-0.5 rounded">Connected</span>
                          </div>
                        ))}
                        {!hasGoogle && (
                          <button
                            type="button"
                            onClick={handleLinkGoogle}
                            disabled={linkingProvider}
                            className="flex items-center gap-2 text-sm text-white/40 hover:text-white/70 transition mt-1"
                          >
                            <Link2 className="h-4 w-4" />
                            {linkingProvider ? 'Linking…' : 'Link Google account'}
                          </button>
                        )}
                      </div>
                    </Section>

                    {/* Password */}
                    <Section title="Password">
                      {showPasswordForm ? (
                        <div className="space-y-3">
                          <input
                            type="password"
                            value={newPassword}
                            onChange={e => setNewPassword(e.target.value)}
                            placeholder="New password (min 8 characters)"
                            className="w-full bg-white/[0.05] border border-white/12 rounded-lg px-3.5 py-2.5 text-sm text-white placeholder:text-white/25 focus:outline-none focus:border-primary/50"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={handleChangePassword}
                              disabled={changingPassword}
                              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary hover:bg-primary/90 text-white text-sm font-medium transition disabled:opacity-50"
                            >
                              {changingPassword ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                              Update password
                            </button>
                            <button type="button" onClick={() => setShowPasswordForm(false)} className="px-4 py-2 rounded-lg border border-white/15 text-white/50 text-sm hover:text-white transition">
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowPasswordForm(true)}
                          className="flex items-center gap-2 text-sm text-white/50 hover:text-white transition"
                        >
                          <Lock className="h-4 w-4" />
                          Change password
                        </button>
                      )}
                    </Section>

                    <Section title="Help & security">
                      <div className="space-y-1">
                        <LinkRow label="User guide" hint="How each part of LoreBook works." onClick={() => navigate('/guide')} />
                        <LinkRow label="Privacy & security" hint="How your memories are protected." onClick={() => navigate('/security')} />
                      </div>
                    </Section>

                    {/* Plan & billing (absorbed the old Subscription tab) */}
                    <div>
                      <h3 className="text-sm font-semibold uppercase tracking-[0.5px] text-white/50 mb-3">Plan & Billing</h3>
                      <SubscriptionManagement />
                    </div>
                  </div>
                )}

                {/* ── CONNECTED AIs & IMPORTS ─────────────────────────────────────── */}
                {activeTab === 'connected' && (
                  <div className="space-y-6">
                    <div>
                      <h3 className="text-sm font-semibold uppercase tracking-[0.5px] text-white/50">User Connectivity</h3>
                      <p className="mt-1 text-sm text-white/45">Connect personal accounts to pull posts, commits, and moments into your lore — X keeps catching up quietly when you open Home.</p>
                    </div>

                    <IntegrationsStack />

                    <Section title="Import Your Lore">
                      <ChatGPTLoreMigration
                        onOpenMemoryReview={() => navigate('/review')}
                      />
                      <button
                        type="button"
                        onClick={() => navigate('/discovery/import-lore')}
                        className="mt-3 flex items-center gap-1.5 text-sm text-white/50 hover:text-white transition"
                      >
                        <Download className="h-4 w-4" />
                        More import options (bulk transfer from another AI or your notes)
                      </button>
                    </Section>

                    {authority?.canUseHivemind && (
                      <Section title="Hivemind">
                        <LinkRow label="Open Hivemind" hint="The memory your connected AIs share." onClick={() => navigate('/hivemind')} />
                      </Section>
                    )}

                    {userIsAdmin && (
                    <>
                    <div className="pt-2">
                      <h3 className="text-sm font-semibold uppercase tracking-[0.5px] text-white/50">Development & Admin</h3>
                      <p className="mt-1 text-sm text-white/45">Quick links to the platforms powering LoreBook (Supabase, Railway, Vercel, Stripe, OpenAI, GitHub, etc).</p>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-white/[0.015] p-4 text-sm">
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {[
                          { name: 'Supabase', href: 'https://supabase.com/dashboard', desc: 'Database, Auth, Storage' },
                          { name: 'Railway', href: 'https://railway.app/dashboard', desc: 'Backend hosting' },
                          { name: 'Vercel', href: 'https://vercel.com', desc: 'Frontend deploys' },
                          { name: 'Stripe', href: 'https://dashboard.stripe.com', desc: 'Subscriptions & billing' },
                          { name: 'OpenAI', href: 'https://platform.openai.com', desc: 'AI models & usage' },
                          { name: 'GitHub', href: 'https://github.com/abelxmendoza/Lore-Book', desc: 'Source & CI' },
                        ].map((svc) => (
                          <a
                            key={svc.name}
                            href={svc.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="group flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2.5 text-sm text-white/80 transition hover:border-white/20 hover:bg-white/[0.04]"
                          >
                            <div>
                              <div className="font-medium text-white/90 group-hover:text-white">{svc.name}</div>
                              <div className="text-[11px] text-white/40">{svc.desc}</div>
                            </div>
                            <span className="text-white/30 group-hover:text-white/60">↗</span>
                          </a>
                        ))}
                      </div>
                      <p className="mt-3 text-[11px] text-white/35">These are read-only links for development and operations. No personal data leaves LoreBook.</p>
                    </div>
                    </>
                    )}
                  </div>
                )}

                {/* ── MEMORY & DATA ─────────────────────────────────────── */}
                {activeTab === 'memory' && (
                  <div className="space-y-5">
                    {/* Living Memory controls (moved from Discovery) */}
                    <LivingMemoryPanel />

                    {/* Storage — estimate from journal entries + attachments only */}
                    {storageUsage && (
                      <Section title="Storage">
                        <div className="space-y-3">
                          <div className="flex justify-between text-sm">
                            <span className="text-white/50">Journal entries (estimated size)</span>
                            <span className="text-white tabular-nums">{(storageUsage.memories / 1024).toFixed(1)} KB</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-white/50">Attachments</span>
                            <span className="text-white tabular-nums">{(storageUsage.attachments / 1024).toFixed(1)} KB</span>
                          </div>
                          <div className="flex justify-between text-sm font-medium border-t border-white/8 pt-2 mt-1">
                            <span className="text-white/70">Total measured</span>
                            <span className="text-white tabular-nums">{(storageUsage.used / 1024).toFixed(1)} KB</span>
                          </div>
                          <p className="text-xs text-white/30 leading-relaxed">
                            This measures journal-entry text and uploaded attachments only. Other records
                            (conversations, canon facts, timeline derivations) are not counted here.
                          </p>
                        </div>
                      </Section>
                    )}

                    {/* Repair duplicate memories (dry-run first, confirm, soft-archive) */}
                    <Section title="Repair Duplicate Memories">
                      <RepairDuplicatesPanel />
                    </Section>

                    {/* Fix import dates (dry-run first, confirm, re-date to original year) */}
                    <Section title="Fix Import Dates">
                      <FixImportDatesPanel />
                    </Section>

                    {/* Export — honest scope: a fixed set of tables, not everything */}
                    <Section title="Export Your Data">
                      <p className="text-sm text-white/45 mb-4 leading-relaxed">
                        Downloads a file with your journal entries, timeline events, tasks, chapters,
                        characters (including their social handles), relationships, people and places,
                        task–memory bridges, voice memos, eras, agent session summaries, and your
                        activity/audit logs. That is the full scope of this export today — it does not
                        yet include conversations, canon facts, connected-app records, or attachments.
                        If any part cannot be read, the export fails instead of silently leaving it out.
                        Exporting does not disconnect any AI; revoke connected AIs in the Integrations
                        tab if you want access to stop.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleExport('json')}
                          disabled={saving}
                          className="flex items-center gap-1.5 px-4 py-2 rounded-lg border border-white/15 text-white/70 text-sm hover:text-white hover:border-white/30 transition disabled:opacity-50"
                        >
                          <Download className="h-4 w-4" />
                          Export JSON
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExport('csv')}
                          disabled={saving}
                          className="flex items-center gap-1.5 px-4 py-2 rounded-lg border border-white/15 text-white/70 text-sm hover:text-white hover:border-white/30 transition disabled:opacity-50"
                        >
                          <FileText className="h-4 w-4" />
                          Export CSV
                        </button>
                      </div>
                      <p className="text-xs text-white/30 mt-3">
                        CSV contains one row per record (table, record id, and the full record as JSON).
                      </p>
                    </Section>

                    {/* Activity (folded in from its old tab) */}
                    <Section title="Activity">
                      <ActivityTab
                        logs={activityLogs}
                        loading={loading}
                        user={user ? { created_at: user.created_at } : null}
                        onRefresh={async () => { const data = await fetchActivityLogs().catch(() => null); if (data) setActivityLogs(data); }}
                        onLogEvent={async (_action: string) => {}}
                      />
                    </Section>

                    <Section title="Look closer">
                      <div className="space-y-1">
                        <LinkRow label="Knowledge records" hint="Everything LoreBook has stored as knowledge." onClick={() => navigate('/what-ai-knows')} />
                        <LinkRow label="Entity maintenance" hint="Merge duplicates and settle naming conflicts." onClick={() => navigate('/entities')} />
                      </div>
                    </Section>

                    {/* Delete account — honest scope */}
                    <Section title="Danger Zone">
                      <p className="text-sm text-white/45 mb-4 leading-relaxed">
                        Deletes everything in the export above — journal entries, timeline events, tasks,
                        chapters, characters and their handles, relationships, people and places,
                        task–memory bridges, voice memos, eras, agent session summaries, and
                        activity/audit logs — then deletes your sign-in account. If any part fails,
                        you will be told and your sign-in account is kept so you can retry; success is
                        only reported when deletion actually completed. Treat this as permanent and
                        export first if you want a copy. Backups may persist briefly for disaster
                        recovery before being purged, and aggregated or de-identified analytics may be
                        retained longer. Deleting here cannot delete copies already shared with a
                        connected AI (ChatGPT, Claude, Grok, …) — delete those chats in that AI too.
                        This cannot be undone.
                      </p>
                      {showDeleteConfirm ? (
                        <div className="rounded-lg border border-red-500/30 bg-red-500/8 p-4 space-y-3">
                          <p className="text-sm text-red-300 font-medium">Are you absolutely sure?</p>
                          <p className="text-xs text-white/40">The records listed above and your sign-in account will be permanently deleted.</p>
                          <div className="flex flex-wrap gap-2">
                            <button type="button" onClick={handleDeleteAccount} disabled={saving} className="px-4 py-2 rounded-lg bg-red-500 hover:bg-red-600 text-white text-sm font-medium transition">
                              Yes, delete my account
                            </button>
                            <button type="button" onClick={() => setShowDeleteConfirm(false)} className="px-4 py-2 rounded-lg border border-white/15 text-white/50 text-sm hover:text-white transition">
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowDeleteConfirm(true)}
                          className="flex items-center gap-2 px-4 py-2 rounded-lg border border-red-500/30 text-red-400 text-sm hover:bg-red-500/10 transition"
                        >
                          <Trash2 className="h-4 w-4" />
                          Delete my account
                        </button>
                      )}
                    </Section>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

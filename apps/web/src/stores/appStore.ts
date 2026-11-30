import { create } from "zustand";
import type { SupportedLocale } from "@vyaparos/localization";
import { hasPermission, type Permission, type UserRole } from "@vyaparos/types";

export interface BranchSummary {
  id: string;
  name: string;
  nameNe?: string | null;
  code: string;
  city: string;
  address?: string | null;
  phone?: string | null;
  isMain: boolean;
}

export interface OrganizationSummary {
  id: string;
  name: string;
  nameNe?: string | null;
  slug: string;
  panNumber?: string | null;
  vatRegistered: boolean;
  city: string;
  province: string;
  fiscalYearCode: string;
  role: UserRole;
  assignedBranchId?: string | null;
  permissions: readonly Permission[];
  branches: BranchSummary[];
  settings?: {
    invoicePrefix: string;
    soundboxEnabled: boolean;
    receiptFooterMessage: string;
  } | null;
  subscription?: {
    tier: string;
    status: string;
    maxUsers: number;
    maxBranches: number;
    maxProducts: number;
  } | null;
}

export interface AuthUser {
  id: string;
  email: string;
  phone: string;
  fullName: string;
  isSuperAdmin: boolean;
  isEmailVerified?: boolean;
  mustChangePassword?: boolean;
  preferredLocale: string;
}

export interface ToastItem {
  id: string;
  type: "success" | "error" | "info" | "warning";
  title: string;
  message?: string;
}

interface AppState {
  user: AuthUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  organizations: OrganizationSummary[];
  activeOrganizationId: string | null;
  activeBranchId: string | null;
  locale: SupportedLocale;
  calendarMode: "BS" | "AD";
  nepaliDigits: boolean;
  soundboxEnabled: boolean;
  simulatedOffline: boolean;
  deviceId: string;
  toasts: ToastItem[];

  setAuthSession: (payload: {
    user: AuthUser;
    organizations: OrganizationSummary[];
    accessToken: string;
    refreshToken: string;
  }) => void;
  updateTokens: (tokens: { accessToken: string; refreshToken: string }) => void;
  updateOrganizations: (orgs: OrganizationSummary[]) => void;
  logout: () => void;
  setActiveOrganization: (orgId: string) => void;
  setActiveBranch: (branchId: string) => void;
  setLocale: (locale: SupportedLocale) => void;
  toggleCalendarMode: () => void;
  toggleNepaliDigits: () => void;
  toggleSoundbox: () => void;
  setSimulatedOffline: (offline: boolean) => void;
  addToast: (toast: Omit<ToastItem, "id">) => void;
  removeToast: (id: string) => void;
  can: (permission: Permission) => boolean;
}

const STORAGE_KEY = "vyaparos_session_v1";
const PREFS_KEY = "vyaparos_prefs_v1";

function loadPersistedSession() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem("vyaparos_device_id");
    if (existing) return existing;
    const created = `DEV-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    localStorage.setItem("vyaparos_device_id", created);
    return created;
  } catch {
    return "DEV-WEB";
  }
}

const initialSession = loadPersistedSession();
const initialPrefs = loadPrefs();

export const useAppStore = create<AppState>((set, get) => ({
  user: initialSession?.user ?? null,
  accessToken: initialSession?.accessToken ?? null,
  refreshToken: initialSession?.refreshToken ?? null,
  organizations: initialSession?.organizations ?? [],
  activeOrganizationId: initialSession?.activeOrganizationId ?? null,
  activeBranchId: initialSession?.activeBranchId ?? null,
  locale: initialPrefs.locale ?? "en",
  calendarMode: initialPrefs.calendarMode ?? "BS",
  nepaliDigits: initialPrefs.nepaliDigits ?? false,
  soundboxEnabled: initialPrefs.soundboxEnabled ?? true,
  simulatedOffline: false,
  deviceId: getOrCreateDeviceId(),
  toasts: [],

  setAuthSession: ({ user, organizations, accessToken, refreshToken }) => {
    const firstOrg = organizations[0] ?? null;
    const defaultBranchId =
      firstOrg?.assignedBranchId ?? firstOrg?.branches[0]?.id ?? null;
    const locale = (user.preferredLocale === "ne" ? "ne" : get().locale) as SupportedLocale;

    const next = {
      user,
      organizations,
      accessToken,
      refreshToken,
      activeOrganizationId: firstOrg?.id ?? null,
      activeBranchId: defaultBranchId,
    };
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    set({ ...next, locale });
  },

  updateTokens: ({ accessToken, refreshToken }) => {
    set({ accessToken, refreshToken });
    try {
      const cur = loadPersistedSession() ?? {};
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...cur, accessToken, refreshToken }));
    } catch {
      // ignore
    }
  },

  updateOrganizations: (organizations) => {
    const curOrgId = get().activeOrganizationId;
    const matchedOrg = organizations.find((o) => o.id === curOrgId) ?? organizations[0] ?? null;
    const curBranchId = get().activeBranchId;
    const matchedBranch =
      matchedOrg?.branches.find((b) => b.id === curBranchId)?.id ??
      matchedOrg?.branches[0]?.id ??
      null;

    set({
      organizations,
      activeOrganizationId: matchedOrg?.id ?? null,
      activeBranchId: matchedBranch,
    });
    try {
      const cur = loadPersistedSession() ?? {};
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          ...cur,
          organizations,
          activeOrganizationId: matchedOrg?.id ?? null,
          activeBranchId: matchedBranch,
        })
      );
    } catch {
      // ignore
    }
  },

  logout: () => {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    set({
      user: null,
      accessToken: null,
      refreshToken: null,
      organizations: [],
      activeOrganizationId: null,
      activeBranchId: null,
    });
  },

  setActiveOrganization: (orgId) => {
    const org = get().organizations.find((o) => o.id === orgId);
    const branchId = org?.assignedBranchId ?? org?.branches[0]?.id ?? null;
    set({ activeOrganizationId: orgId, activeBranchId: branchId });
  },

  setActiveBranch: (branchId) => {
    set({ activeBranchId: branchId });
    try {
      const cur = loadPersistedSession() ?? {};
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...cur, activeBranchId: branchId }));
    } catch {
      // ignore
    }
  },

  setLocale: (locale) => {
    set({ locale, nepaliDigits: locale === "ne" });
    try {
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({ ...loadPrefs(), locale, nepaliDigits: locale === "ne" })
      );
    } catch {
      // ignore
    }
  },

  toggleCalendarMode: () => {
    const next = get().calendarMode === "BS" ? "AD" : "BS";
    set({ calendarMode: next });
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadPrefs(), calendarMode: next }));
    } catch {
      // ignore
    }
  },

  toggleNepaliDigits: () => {
    const next = !get().nepaliDigits;
    set({ nepaliDigits: next });
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadPrefs(), nepaliDigits: next }));
    } catch {
      // ignore
    }
  },

  toggleSoundbox: () => {
    const next = !get().soundboxEnabled;
    set({ soundboxEnabled: next });
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadPrefs(), soundboxEnabled: next }));
    } catch {
      // ignore
    }
  },

  setSimulatedOffline: (simulatedOffline) => set({ simulatedOffline }),

  addToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts, { ...toast, id }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 4500);
  },

  removeToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  can: (permission) => {
    const state = get();
    if (state.user?.isSuperAdmin) return true;
    const org = state.organizations.find((o) => o.id === state.activeOrganizationId);
    if (!org) return false;
    return hasPermission(org.role, permission, org.permissions);
  },
}));

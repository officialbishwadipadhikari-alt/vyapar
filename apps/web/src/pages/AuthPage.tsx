import React, { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Building2,
  ExternalLink,
  KeyRound,
  Languages,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { formatBsDate } from "@vyaparos/bs-calendar";
import { ApiError } from "@vyaparos/api-client";
import { api } from "../services/api";
import { getCustomerWebsiteUrl, getPortalMode } from "../config/portals";
import { useAppStore, type AuthUser, type OrganizationSummary } from "../stores/appStore";

const IS_DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true";

const DEMO_ACCOUNTS = [
  {
    label: "Business Owner (All Modules)",
    name: "Ram Prasad Sharma",
    identifier: "ram@himalayankirana.com.np",
    roleBadge: "BUSINESS_OWNER",
    desc: "Full access to Bhadrapur, Kathmandu & Pokhara branches",
  },
  {
    label: "Counter Cashier (नेपाली POS)",
    name: "Sita Rai",
    identifier: "sita@himalayankirana.com.np",
    roleBadge: "CASHIER",
    desc: "Fast POS billing, Khata receipts & Galla drawer",
  },
  {
    label: "Chartered Accountant",
    name: "Hari Krishna Poudel",
    identifier: "hari@himalayankirana.com.np",
    roleBadge: "ACCOUNTANT",
    desc: "Double-entry journals, Trial Balance, VAT & Cheques",
  },
  {
    label: "Platform Super Admin",
    name: "Aarav Adhikari",
    identifier: "superadmin@vyaparos.com.np",
    roleBadge: "SUPER_ADMIN",
    desc: "Multi-tenant SaaS management, quotas & audit logs",
  },
];

function extractOtpErrorMeta(err: unknown): {
  message: string;
  attemptsRemaining: number | null;
  retryAfterSeconds: number | null;
} {
  const message = err instanceof Error ? err.message : "Request failed";
  let attemptsRemaining: number | null = null;
  let retryAfterSeconds: number | null = null;
  if (err instanceof ApiError && err.details && typeof err.details === "object") {
    const det = err.details as Record<string, unknown>;
    if (typeof det.attemptsRemaining === "number") attemptsRemaining = det.attemptsRemaining;
    if (typeof det.retryAfterSeconds === "number") retryAfterSeconds = det.retryAfterSeconds;
  }
  return { message, attemptsRemaining, retryAfterSeconds };
}

export function AuthPage() {
  const location = useLocation();
  const defaultMode = location.pathname.endsWith("/register") ? "register" : "login";

  const [mode, setMode] = useState<"login" | "register" | "verify_email" | "reset" | "force_change">(defaultMode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attemptsRemaining, setAttemptsRemaining] = useState<number | null>(null);
  const [infoBanner, setInfoBanner] = useState<string | null>(null);
  const [devMailPreviewUrl, setDevMailPreviewUrl] = useState<string | null>(null);

  // Login fields (pre-filled ONLY when VITE_DEMO_MODE=true)
  const [identifier, setIdentifier] = useState(IS_DEMO_MODE ? "ram@himalayankirana.com.np" : "");
  const [password, setPassword] = useState(IS_DEMO_MODE ? "Vyapar@2083" : "");

  // Forced bootstrap password change state
  const [currentBootstrapPassword, setCurrentBootstrapPassword] = useState("");
  const [newBootstrapPassword, setNewBootstrapPassword] = useState("");

  // 2-Step Registration fields + Gmail OTP state
  const [regStep, setRegStep] = useState<"DETAILS" | "OTP">("DETAILS");
  const [regOtpCode, setRegOtpCode] = useState("");
  const [regForm, setRegForm] = useState({
    fullName: "",
    email: "",
    phone: "",
    password: "",
    businessName: "",
    businessNameNe: "",
    panNumber: "",
    city: "Bhadrapur",
    province: "Koshi Province",
    branchName: "Main Pasal Branch",
  });

  // Email OTP state (Account Verify + Password Reset)
  const [otpEmail, setOtpEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [otpDispatched, setOtpDispatched] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  const navigate = useNavigate();
  const setAuthSession = useAppStore((s) => s.setAuthSession);
  const addToast = useAppStore((s) => s.addToast);
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  function clearFeedback() {
    setError(null);
    setAttemptsRemaining(null);
    setInfoBanner(null);
    setDevMailPreviewUrl(null);
  }

  async function performLogin(idVal: string, pwVal: string) {
    clearFeedback();
    setLoading(true);
    try {
      const res = await api.post<{
        user: AuthUser;
        organizations: OrganizationSummary[];
        accessToken: string;
        refreshToken: string;
      }>("/auth/login", { identifier: idVal, password: pwVal, deviceName: "VyaparOS Web Counter" });

      setAuthSession(res);

      if (res.user.mustChangePassword) {
        setCurrentBootstrapPassword(pwVal);
        setMode("force_change");
        setInfoBanner(
          "Initial bootstrap password detected. Please set a new private password before continuing. / सुरक्षाका लागि सुरुवाती पासवर्ड परिवर्तन गर्नुहोस्।"
        );
        return;
      }

      addToast({
        type: "success",
        title: `नमस्ते, ${res.user.fullName}!`,
        message: `Signed in to ${res.organizations[0]?.name ?? "VyaparOS Nepal"}`,
      });
      navigate(res.user.isSuperAdmin && res.organizations.length === 0 ? "/admin" : "/launcher");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setLoading(false);
    }
  }

  // Step 1 of Registration: Send 6-Digit OTP to Gmail before creating the business
  async function handleRequestRegistrationOtp(e?: React.FormEvent) {
    if (e) e.preventDefault();
    clearFeedback();
    setLoading(true);
    try {
      const res = await api.post<{
        sent: boolean;
        email: string;
        resendCooldownSeconds: number;
        message: string;
        devMailPreviewUrl?: string;
      }>("/auth/register/send-otp", {
        email: regForm.email.trim(),
        phone: regForm.phone.trim(),
        businessName: regForm.businessName.trim(),
        businessNameNe: regForm.businessNameNe.trim() || undefined,
      });
      setRegOtpCode("");
      setRegStep("OTP");
      setResendCooldown(res.resendCooldownSeconds || 60);
      setInfoBanner(res.message);
      if (res.devMailPreviewUrl) {
        setDevMailPreviewUrl(res.devMailPreviewUrl);
      }
    } catch (err) {
      const meta = extractOtpErrorMeta(err);
      if (meta.retryAfterSeconds) setResendCooldown(meta.retryAfterSeconds);
      setError(meta.message);
    } finally {
      setLoading(false);
    }
  }

  // Step 2 of Registration: Verify 6-Digit Gmail OTP & Create Organization + Workspace
  async function handleCompleteRegistration(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setAttemptsRemaining(null);
    setLoading(true);
    try {
      const res = await api.post<{
        user: AuthUser;
        organizations: OrganizationSummary[];
        accessToken: string;
        refreshToken: string;
      }>("/auth/register", {
        ...regForm,
        otpCode: regOtpCode.trim(),
        vatRegistered: true,
      });
      setAuthSession(res);
      addToast({
        type: "success",
        title: "Email Verified & Business Provisioned!",
        message: `Welcome to VyaparOS Nepal, ${res.user.fullName}! (${res.organizations[0]?.name})`,
      });
      navigate("/launcher");
    } catch (err) {
      const meta = extractOtpErrorMeta(err);
      setAttemptsRemaining(meta.attemptsRemaining);
      setError(meta.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSendEmailVerifyOtp() {
    clearFeedback();
    setLoading(true);
    try {
      const res = await api.post<{
        resendCooldownSeconds: number;
        message: string;
        devMailPreviewUrl?: string;
      }>("/auth/otp/send", {
        email: otpEmail.trim(),
      });
      setOtpDispatched(true);
      setResendCooldown(res.resendCooldownSeconds || 60);
      setInfoBanner(res.message);
      if (res.devMailPreviewUrl) setDevMailPreviewUrl(res.devMailPreviewUrl);
    } catch (err) {
      const meta = extractOtpErrorMeta(err);
      if (meta.retryAfterSeconds) setResendCooldown(meta.retryAfterSeconds);
      setError(meta.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirmEmailVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setAttemptsRemaining(null);
    setLoading(true);
    try {
      await api.post("/auth/verify-otp", { email: otpEmail.trim(), otpCode: otpCode.trim() });
      addToast({
        type: "success",
        title: "Email Verified! / इमेल प्रमाणित भयो",
        message: `${otpEmail.trim()} is now verified.`,
      });
      setOtpCode("");
      setOtpDispatched(false);
      setDevMailPreviewUrl(null);
      setMode("login");
    } catch (err) {
      const meta = extractOtpErrorMeta(err);
      setAttemptsRemaining(meta.attemptsRemaining);
      setError(meta.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSendPasswordResetOtp() {
    clearFeedback();
    setLoading(true);
    try {
      const res = await api.post<{
        resendCooldownSeconds: number;
        message: string;
        devMailPreviewUrl?: string;
      }>("/auth/forgot-password", {
        email: otpEmail.trim(),
      });
      setOtpDispatched(true);
      setResendCooldown(res.resendCooldownSeconds || 60);
      setInfoBanner(res.message);
      if (res.devMailPreviewUrl) setDevMailPreviewUrl(res.devMailPreviewUrl);
    } catch (err) {
      const meta = extractOtpErrorMeta(err);
      if (meta.retryAfterSeconds) setResendCooldown(meta.retryAfterSeconds);
      setError(meta.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirmPasswordReset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setAttemptsRemaining(null);
    setLoading(true);
    try {
      await api.post("/auth/reset-password", {
        email: otpEmail.trim(),
        otpCode: otpCode.trim(),
        newPassword: resetNewPassword,
      });
      addToast({
        type: "success",
        title: "Password Reset Complete / पासवर्ड रिसेट भयो",
        message: "Sign in with your new password.",
      });
      setIdentifier(otpEmail.trim());
      setPassword("");
      setOtpCode("");
      setResetNewPassword("");
      setOtpDispatched(false);
      setDevMailPreviewUrl(null);
      setMode("login");
    } catch (err) {
      const meta = extractOtpErrorMeta(err);
      setAttemptsRemaining(meta.attemptsRemaining);
      setError(meta.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleForcedPasswordChange(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.post("/auth/change-password", {
        currentPassword: currentBootstrapPassword,
        newPassword: newBootstrapPassword,
      });
      addToast({
        type: "success",
        title: "Password Updated",
        message: "Bootstrap password replaced successfully.",
      });
      navigate("/launcher");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update password");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-center py-6 px-3 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-5xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-lg font-bold text-white">
              V
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900">
                  VyaparOS Seller Center (पसल र बिक्रेता प्रणाली)
                </h1>
                <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-900">
                  Shopkeeper System
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Shopkeeper POS, Online Order Fulfillment, Inventory & Nepal 13% VAT Accounting •{" "}
                {formatBsDate(new Date(), { locale: "en", format: "long", nepaliDigits: false })}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {getPortalMode() === "seller" ? (
              <a
                href={getCustomerWebsiteUrl("/")}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <span>{locale === "ne" ? "ग्राहक वेबसाइट हेर्नुहोस् ↗" : "Open Customer Website ↗"}</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            ) : (
              <button
                type="button"
                onClick={() => navigate("/")}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{locale === "ne" ? "ग्राहक बजार (Shop)" : "Customer Marketplace"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setLocale(locale === "en" ? "ne" : "en")}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Languages className="h-4 w-4" />
              <span>{locale === "en" ? "नेपाली भाषा" : "English"}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Form Card */}
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm">
            {mode !== "force_change" && (
              <div className="mb-5 grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    clearFeedback();
                  }}
                  className={`min-h-[40px] rounded-md px-2 py-1.5 text-xs font-semibold ${
                    mode === "login" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                  }`}
                >
                  Sign In (लग-इन)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("register");
                    setRegStep("DETAILS");
                    clearFeedback();
                  }}
                  className={`min-h-[40px] rounded-md px-2 py-1.5 text-xs font-semibold ${
                    mode === "register" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                  }`}
                >
                  Register Pasal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("verify_email");
                    setOtpDispatched(false);
                    clearFeedback();
                  }}
                  className={`min-h-[40px] rounded-md px-2 py-1.5 text-xs font-semibold ${
                    mode === "verify_email" || mode === "reset"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600"
                  }`}
                >
                  Email OTP / Reset
                </button>
              </div>
            )}

            {error && (
              <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 space-y-1">
                <p className="font-medium">{error}</p>
                {attemptsRemaining !== null && attemptsRemaining > 0 && (
                  <p className="text-[11px] font-semibold">
                    Remaining OTP attempts / बाँकी प्रयास: {attemptsRemaining}
                  </p>
                )}
              </div>
            )}

            {infoBanner && (
              <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 space-y-2">
                <p>{infoBanner}</p>
                {devMailPreviewUrl && (
                  <a
                    href={devMailPreviewUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-800"
                  >
                    <span>Open Sent Verification Email (Dev Webmail Inbox)</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            )}

            {mode === "login" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  performLogin(identifier, password);
                }}
                className="space-y-4"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Email or Nepali Mobile Number (+977)
                  </label>
                  <div className="relative">
                    <Phone className="h-4 w-4 text-slate-400 absolute left-3 top-3.5" />
                    <input
                      type="text"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="owner@mypasal.com.np or 98XXXXXXXX"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700">Password</label>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpEmail(identifier.includes("@") ? identifier : "");
                        setOtpDispatched(false);
                        clearFeedback();
                        setMode("reset");
                      }}
                      className="text-xs font-semibold text-brand-600 hover:text-brand-700"
                    >
                      Forgot password? / पासवर्ड बिर्सनुभयो?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-3.5" />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-brand-600 focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="min-h-[44px] w-full rounded-lg bg-brand-600 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {loading ? "Signing in..." : "Open Business Workspace"}
                </button>
              </form>
            )}

            {mode === "register" && regStep === "DETAILS" && (
              <form onSubmit={handleRequestRegistrationOtp} className="space-y-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  <strong>Step 1 of 2:</strong> Enter your business & Gmail details. We will send a 6-digit verification code to your email before creating your workspace.
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Owner Full Name *</label>
                    <input
                      type="text"
                      required
                      value={regForm.fullName}
                      onChange={(e) => setRegForm({ ...regForm, fullName: e.target.value })}
                      placeholder="e.g. Binod Thapa"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Nepali Mobile (98/97/96...) *</label>
                    <input
                      type="text"
                      required
                      value={regForm.phone}
                      onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                      placeholder="9841234567"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Gmail / Email Address *</label>
                    <input
                      type="email"
                      required
                      value={regForm.email}
                      onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                      placeholder="you@gmail.com"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Password (min 8 chars) *</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={regForm.password}
                      onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
                      placeholder="••••••••"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Business / Pasal Name *</label>
                    <input
                      type="text"
                      required
                      value={regForm.businessName}
                      onChange={(e) => setRegForm({ ...regForm, businessName: e.target.value })}
                      placeholder="Mechi Kirana & Suppliers"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">PAN / VAT Number (9 digits)</label>
                    <input
                      type="text"
                      value={regForm.panNumber}
                      onChange={(e) => setRegForm({ ...regForm, panNumber: e.target.value })}
                      placeholder="609123456"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">City / Municipality</label>
                    <input
                      type="text"
                      value={regForm.city}
                      onChange={(e) => setRegForm({ ...regForm, city: e.target.value })}
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Province</label>
                    <select
                      value={regForm.province}
                      onChange={(e) => setRegForm({ ...regForm, province: e.target.value })}
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                    >
                      <option>Koshi Province</option>
                      <option>Madhesh Province</option>
                      <option>Bagmati Province</option>
                      <option>Gandaki Province</option>
                      <option>Lumbini Province</option>
                      <option>Karnali Province</option>
                      <option>Sudurpashchim Province</option>
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="min-h-[44px] w-full rounded-lg bg-brand-600 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {loading
                    ? "Sending 6-Digit Verification OTP..."
                    : "Send 6-Digit Verification OTP to Email →"}
                </button>
              </form>
            )}

            {mode === "register" && regStep === "OTP" && (
              <form onSubmit={handleCompleteRegistration} className="space-y-4">
                <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      Step 2 of 2 — Verify Gmail / Email ({regForm.email})
                    </p>
                    <p className="text-[11px] text-slate-500">
                      तपाईंको इमेलमा पठाइएको ६-अंकको कोड राख्नुहोस् (१० मिनेटसम्म मान्य)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRegStep("DETAILS");
                      setError(null);
                      setAttemptsRemaining(null);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" /> Edit Details
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    6-Digit Email Verification Code *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    autoFocus
                    value={regOtpCode}
                    onChange={(e) => setRegOtpCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="000000"
                    className="min-h-[48px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-center font-mono text-xl tracking-widest focus:border-brand-600 focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading || regOtpCode.length !== 6}
                  className="min-h-[44px] w-full rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {loading
                    ? "Verifying OTP & Provisioning Nepal Chart of Accounts..."
                    : "Verify OTP & Launch Business Workspace"}
                </button>

                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="text-slate-500">Didn't receive the code?</span>
                  <button
                    type="button"
                    disabled={loading || resendCooldown > 0}
                    onClick={() => void handleRequestRegistrationOtp()}
                    className="font-semibold text-brand-700 hover:text-brand-800 disabled:text-slate-400"
                  >
                    {resendCooldown > 0 ? `Resend code in ${resendCooldown}s` : "Resend 6-digit OTP"}
                  </button>
                </div>
              </form>
            )}

            {(mode === "verify_email" || mode === "reset") && (
              <div className="space-y-4">
                <div className="flex gap-2 border-b border-slate-200 pb-3 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setMode("verify_email");
                      setOtpDispatched(false);
                      clearFeedback();
                    }}
                    className={`rounded-md px-3 py-1.5 font-semibold ${
                      mode === "verify_email" ? "bg-brand-50 text-brand-700" : "text-slate-600"
                    }`}
                  >
                    Verify Account Email (इमेल प्रमाणीकरण)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode("reset");
                      setOtpDispatched(false);
                      clearFeedback();
                    }}
                    className={`rounded-md px-3 py-1.5 font-semibold ${
                      mode === "reset" ? "bg-brand-50 text-brand-700" : "text-slate-600"
                    }`}
                  >
                    Reset Password (पासवर्ड रिसेट)
                  </button>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Registered Email Address / दर्ता गरिएको इमेल ठेगाना
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-3.5" />
                      <input
                        type="email"
                        required
                        value={otpEmail}
                        onChange={(e) => setOtpEmail(e.target.value)}
                        placeholder="owner@mypasal.com.np"
                        className="min-h-[44px] w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={loading || !otpEmail.trim() || resendCooldown > 0}
                      onClick={mode === "verify_email" ? handleSendEmailVerifyOtp : handleSendPasswordResetOtp}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {resendCooldown > 0
                        ? `Resend in ${resendCooldown}s`
                        : otpDispatched
                        ? "Resend 6-Digit Code"
                        : "Send 6-Digit Email Code"}
                    </button>
                  </div>
                </div>

                {otpDispatched && (
                  <form
                    onSubmit={mode === "verify_email" ? handleConfirmEmailVerifyOtp : handleConfirmPasswordReset}
                    className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
                  >
                    <p className="text-xs text-slate-700 font-medium">
                      Check your email for the 6-digit code (valid for 10 minutes) / तपाईंको इमेलमा पठाइएको ६-अंकको कोड राख्नुहोस्:
                    </p>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        6-Digit Verification Code *
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                        placeholder="000000"
                        className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-center font-mono text-lg tracking-widest"
                      />
                    </div>

                    {mode === "reset" && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          New Password (min 8 characters) / नयाँ पासवर्ड *
                        </label>
                        <input
                          type="password"
                          minLength={8}
                          required
                          value={resetNewPassword}
                          onChange={(e) => setResetNewPassword(e.target.value)}
                          placeholder="Enter strong new password"
                          className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={loading || otpCode.length !== 6}
                      className="min-h-[44px] w-full rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {mode === "verify_email" ? "Verify Email Address" : "Confirm Code & Reset Password"}
                    </button>
                  </form>
                )}
              </div>
            )}

            {mode === "force_change" && (
              <form onSubmit={handleForcedPasswordChange} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    New Private Password (min 8 characters) *
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newBootstrapPassword}
                    onChange={(e) => setNewBootstrapPassword(e.target.value)}
                    placeholder="Set a new strong password"
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading || newBootstrapPassword.length < 8}
                  className="min-h-[44px] w-full rounded-lg bg-brand-600 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {loading ? "Updating Password..." : "Save New Password & Continue"}
                </button>
              </form>
            )}
          </div>

          {/* Right Panel: Demo Role Cards ONLY when VITE_DEMO_MODE=true, else Production Overview */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm flex flex-col justify-between">
            {IS_DEMO_MODE ? (
              <div>
                <div className="flex items-center gap-2 text-slate-900">
                  <KeyRound className="h-4 w-4 text-brand-600" />
                  <h2 className="text-sm font-bold">Demo Workspace Roles (VITE_DEMO_MODE=true)</h2>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Pre-seeded with <strong>Koshi Himalayan Kirana & Wholesale</strong> (Bhadrapur, Kathmandu & Pokhara
                  branches, FY 2083/84).
                </p>

                <div className="mt-4 space-y-2.5">
                  {DEMO_ACCOUNTS.map((acc) => (
                    <button
                      key={acc.identifier}
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setMode("login");
                        setIdentifier(acc.identifier);
                        setPassword("Vyapar@2083");
                        void performLogin(acc.identifier, "Vyapar@2083");
                      }}
                      className="w-full rounded-lg border border-slate-200 p-3 text-left transition-colors hover:border-brand-500 hover:bg-brand-50/40"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-900">{acc.label}</span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-mono font-semibold text-slate-700">
                          {acc.roleBadge}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600">{acc.desc}</p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-slate-900">
                  <ShieldCheck className="h-5 w-5 text-emerald-600" />
                  <h2 className="text-sm font-bold">
                    Built for Nepali Retail, Wholesale & Accounting
                  </h2>
                </div>
                <ul className="space-y-2.5 text-xs text-slate-600">
                  <li className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <strong className="text-slate-900 block">Offline-First Counter POS (गल्ला र बिलिङ)</strong>
                    Works through internet drops with IndexedDB outbox sync & idempotent replay.
                  </li>
                  <li className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <strong className="text-slate-900 block">13% Nepal VAT & Balanced Double-Entry</strong>
                    Exact integer paisa ledgers, Bikram Sambat FY 2083/84 calendar, Trial Balance & Khata.
                  </li>
                  <li className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <strong className="text-slate-900 block">Email OTP Security (इमेल प्रमाणीकरण)</strong>
                    HMAC-protected 6-digit email verification for new business registration, password recovery & customer Khata access.
                  </li>
                </ul>
              </div>
            )}

            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600">
              <p className="font-bold text-slate-900">
                {locale === "ne"
                  ? "बिक्रेता खाता सुरक्षा र अनलाइन अर्डर बिलिङ"
                  : "Dedicated Shopkeeper & Staff Portal"}
              </p>
              <p className="mt-1 text-[11px] text-slate-600">
                Manage Counter POS, fulfill online customer orders, generate official 13% VAT Tax Invoices, and print A4 or 80mm thermal bills.
              </p>
            </div>

            <div className="mt-5 border-t border-slate-200 pt-3 grid grid-cols-3 gap-2 text-center text-[11px] text-slate-500">
              <div className="flex flex-col items-center gap-1">
                <Building2 className="h-4 w-4 text-brand-600" />
                <span>Multi-Branch</span>
              </div>
              <div className="flex flex-col items-center gap-1">
                <UserCheck className="h-4 w-4 text-emerald-600" />
                <span>EN + नेपाली</span>
              </div>
              <div className="flex flex-col items-center gap-1">
                <ShieldCheck className="h-4 w-4 text-amber-600" />
                <span>Offline Ready</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

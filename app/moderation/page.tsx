"use client";

import { useCallback, useEffect, useState, useMemo } from "react";
import Link from "next/link";
import Image from "next/image";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import {
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  FileText,
  Clock,
  Search,
  ExternalLink,
  Loader2,
  Users,
  AlertTriangle,
  ArrowRight,
  RefreshCw,
  Play,
  MessageSquare,
  Flag,
  X,
} from "lucide-react";
import { DEPARTMENTS } from "@/lib/departments";
import { extractApiError } from "@/lib/api-helpers";
import YoutubeIcon from "@/components/icons/YoutubeIcon";
import { useAuth } from "@/context/AuthContext";
import UserManagementTab from "./components/UserManagementTab";
import type {
  UserProfile,
  SubmissionItem,
  UserDirectoryItem,
  MaterialRequestItem,
  ResourceReportItem,
} from "./types";

const PRESET_REJECTION_REASONS = [
  "Incomplete notes or missing key chapters.",
  "Low scan legibility or blurriness.",
  "Mismatched course syllabus / wrong academic level.",
  "Duplicate material already approved in the vault.",
  "Unrelated content or test file.",
];

export default function ModerationPortalPage() {
  const { user: authUser, loading: authLoading } = useAuth();
  const loadingAuth = authLoading;
  const currentUser: UserProfile | null = useMemo(
    () =>
      authUser
        ? {
            id: authUser.id,
            name: authUser.name,
            email: authUser.email,
            role: authUser.role || "STUDENT",
            department: authUser.department,
            level: authUser.level,
            avatar: authUser.avatar,
          }
        : null,
    [authUser]
  );

  // Active top portal tab: "queue" | "requests" | "reports" | "users"
  const [activePortalTab, setActivePortalTab] = useState<"queue" | "requests" | "reports" | "users">("queue");

  // Review Queue state (server-filtered & paginated so pending items never disappear past 150 rows)
  const QUEUE_PAGE_SIZE = 50;
  const [submissions, setSubmissions] = useState<SubmissionItem[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const [queueOffset, setQueueOffset] = useState(0);
  const [statusCounts, setStatusCounts] = useState({
    pending: 0,
    approved: 0,
    rejected: 0,
    total: 0,
  });
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PENDING_REVIEW" | "APPROVED" | "REJECTED">("PENDING_REVIEW");
  const [departmentFilter, setDepartmentFilter] = useState("ALL");
  const [mediumFilter, setMediumFilter] = useState<"ALL" | "PDF" | "YOUTUBE">("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  // Reject Dialog state
  const [rejectingItem, setRejectingItem] = useState<SubmissionItem | null>(null);
  const [rejectionReasonText, setRejectionReasonText] = useState("");
  const [isProcessingAction, setIsProcessingAction] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // User Management state (Admin only)
  const [usersList, setUsersList] = useState<UserDirectoryItem[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);

  // Student Material Requests & Issue Reports state (loaded lazily on tab visit)
  const [materialRequests, setMaterialRequests] = useState<MaterialRequestItem[]>([]);
  const [requestsLoaded, setRequestsLoaded] = useState(false);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [resourceReports, setResourceReports] = useState<ResourceReportItem[]>([]);
  const [reportsLoaded, setReportsLoaded] = useState(false);
  const [reportsLoading, setReportsLoading] = useState(false);

  const fetchSubmissions = useCallback(
    async (
      targetStatus: "ALL" | "PENDING_REVIEW" | "APPROVED" | "REJECTED" = statusFilter,
      targetOffset: number = queueOffset,
      signal?: AbortSignal
    ) => {
      setQueueLoading(true);
      try {
        const res = await fetch(
          `/api/moderation?status=${encodeURIComponent(targetStatus)}&limit=${QUEUE_PAGE_SIZE}&offset=${targetOffset}`,
          { cache: "no-store", signal }
        );
        const data = await res.json();
        if (res.ok && data.success) {
          setSubmissions(data.submissions || []);
          if (data.counts) {
            setStatusCounts(data.counts);
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        console.error("Failed to fetch moderation queue:", err);
      } finally {
        setQueueLoading(false);
      }
    },
    [statusFilter, queueOffset]
  );

  const fetchRequests = useCallback(async (signal?: AbortSignal) => {
    setRequestsLoading(true);
    try {
      const res = await fetch("/api/requests?status=ALL", { cache: "no-store", signal });
      const data = await res.json();
      if (res.ok && data.success) {
        setMaterialRequests(data.requests || data.data || []);
        setRequestsLoaded(true);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      console.error("Failed to fetch material requests:", err);
    } finally {
      setRequestsLoading(false);
    }
  }, []);

  const fetchReports = useCallback(async (signal?: AbortSignal) => {
    setReportsLoading(true);
    try {
      const res = await fetch("/api/moderation/reports?status=ALL", {
        cache: "no-store",
        signal,
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setResourceReports(data.reports || data.data || []);
        setReportsLoaded(true);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      console.error("Failed to fetch resource reports:", err);
    } finally {
      setReportsLoading(false);
    }
  }, []);

  const handleToggleRequestStatus = async (id: string, status: "OPEN" | "FULFILLED") => {
    try {
      const res = await fetch("/api/requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setMaterialRequests((prev) =>
          prev.map((r) => (r.id === id ? { ...r, status } : r))
        );
      }
    } catch (err) {
      console.error("Failed to update request:", err);
    }
  };

  const handleResolveReport = async (reportId: string) => {
    try {
      const res = await fetch("/api/moderation/reports", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportId }),
      });
      if (res.ok) {
        setResourceReports((prev) =>
          prev.map((r) => (r.id === reportId ? { ...r, status: "RESOLVED" } : r))
        );
      }
    } catch (err) {
      console.error("Failed to resolve report:", err);
    }
  };

  // Load only the active queue slice on mount / filter / pagination change
  useEffect(() => {
    if (!currentUser || (currentUser.role !== "MODERATOR" && currentUser.role !== "ADMIN")) {
      return;
    }

    let active = true;
    const controller = new AbortController();
    async function loadQueueSlice() {
      try {
        const res = await fetch(
          `/api/moderation?status=${encodeURIComponent(statusFilter)}&limit=${QUEUE_PAGE_SIZE}&offset=${queueOffset}`,
          { cache: "no-store", signal: controller.signal }
        );
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (active && data?.success) {
          setSubmissions(data.submissions || []);
          if (data.counts) {
            setStatusCounts(data.counts);
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        console.error("Failed to fetch moderation queue:", err);
      } finally {
        if (active) setQueueLoading(false);
      }
    }

    void loadQueueSlice();
    return () => {
      active = false;
      controller.abort();
    };
  }, [currentUser, statusFilter, queueOffset]);

  // Lazy-load Requests tab only when opened
  useEffect(() => {
    if (
      activePortalTab !== "requests" ||
      requestsLoaded ||
      !currentUser ||
      (currentUser.role !== "MODERATOR" && currentUser.role !== "ADMIN")
    ) {
      return;
    }
    let active = true;
    const controller = new AbortController();
    async function loadRequests() {
      try {
        const res = await fetch("/api/requests?status=ALL", {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (active && data?.success) {
          setMaterialRequests(data.requests || data.data || []);
          setRequestsLoaded(true);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        console.error("Failed to fetch material requests:", err);
      } finally {
        if (active) setRequestsLoading(false);
      }
    }
    void loadRequests();
    return () => {
      active = false;
      controller.abort();
    };
  }, [activePortalTab, requestsLoaded, currentUser]);

  // Lazy-load Reports tab only when opened
  useEffect(() => {
    if (
      activePortalTab !== "reports" ||
      reportsLoaded ||
      !currentUser ||
      (currentUser.role !== "MODERATOR" && currentUser.role !== "ADMIN")
    ) {
      return;
    }
    let active = true;
    const controller = new AbortController();
    async function loadReports() {
      try {
        const res = await fetch("/api/moderation/reports?status=ALL", {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (active && data?.success) {
          setResourceReports(data.reports || data.data || []);
          setReportsLoaded(true);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        console.error("Failed to fetch resource reports:", err);
      } finally {
        if (active) setReportsLoading(false);
      }
    }
    void loadReports();
    return () => {
      active = false;
      controller.abort();
    };
  }, [activePortalTab, reportsLoaded, currentUser]);

  useEffect(() => {
    if (activePortalTab !== "users" || currentUser?.role !== "ADMIN") {
      return;
    }

    let active = true;
    const controller = new AbortController();
    async function loadUsers() {
      try {
        const res = await fetch("/api/admin/users", {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (active && data?.success) {
          setUsersList(data.users || []);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        console.error("Failed to fetch users list:", err);
      } finally {
        if (active) {
          setUsersLoading(false);
        }
      }
    }

    void loadUsers();
    return () => {
      active = false;
      controller.abort();
    };
  }, [activePortalTab, currentUser]);

  // Escape key closes rejection dialog
  useEffect(() => {
    if (!rejectingItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRejectingItem(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [rejectingItem]);

  // Handle Approve Action
  const handleApprove = async (submissionId: string) => {
    try {
      setIsProcessingAction(true);
      setActionFeedback(null);
      const res = await fetch("/api/moderation", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId,
          status: "APPROVED",
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(extractApiError(data, "Failed to approve resource."));
      }

      setSubmissions((prev) =>
        statusFilter === "ALL" || statusFilter === "APPROVED"
          ? prev.map((item) =>
              item.id === submissionId
                ? { ...data.submission, submittedBy: data.submission.submittedBy ?? item.submittedBy }
                : item
            )
          : prev.filter((item) => item.id !== submissionId)
      );
      setStatusCounts((prev) => ({
        ...prev,
        pending: Math.max(0, prev.pending - (statusFilter === "PENDING_REVIEW" ? 1 : 0)),
        rejected: Math.max(0, prev.rejected - (statusFilter === "REJECTED" ? 1 : 0)),
        approved: prev.approved + 1,
      }));
      setActionFeedback({
        type: "success",
        text: `Resource approved and published to faculty library!`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error approving resource.";
      setActionFeedback({ type: "error", text: msg });
    } finally {
      setIsProcessingAction(false);
    }
  };

  // Handle Reject Confirmation Action
  const handleConfirmReject = async () => {
    if (!rejectingItem) return;
    if (!rejectionReasonText.trim()) {
      setActionFeedback({
        type: "error",
        text: "Please provide a rejection reason so the student understands what to correct.",
      });
      return;
    }

    try {
      setIsProcessingAction(true);
      setActionFeedback(null);
      const res = await fetch("/api/moderation", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: rejectingItem.id,
          status: "REJECTED",
          rejectionReason: rejectionReasonText.trim(),
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(extractApiError(data, "Failed to reject resource."));
      }

      setSubmissions((prev) =>
        statusFilter === "ALL" || statusFilter === "REJECTED"
          ? prev.map((item) =>
              item.id === rejectingItem.id
                ? { ...data.submission, submittedBy: data.submission.submittedBy ?? item.submittedBy }
                : item
            )
          : prev.filter((item) => item.id !== rejectingItem.id)
      );
      setStatusCounts((prev) => ({
        ...prev,
        pending: Math.max(0, prev.pending - (rejectingItem.status === "PENDING_REVIEW" ? 1 : 0)),
        approved: Math.max(0, prev.approved - (rejectingItem.status === "APPROVED" ? 1 : 0)),
        rejected: prev.rejected + 1,
      }));
      setRejectingItem(null);
      setRejectionReasonText("");
      setActionFeedback({
        type: "success",
        text: `Resource marked as rejected. Contributor feedback recorded.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error rejecting resource.";
      setActionFeedback({ type: "error", text: msg });
    } finally {
      setIsProcessingAction(false);
    }
  };

  // Handle Role Change (Admin only)
  const handleRoleChange = async (targetUserId: string, newRole: string) => {
    try {
      setUpdatingUserId(targetUserId);
      setActionFeedback(null);
      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: targetUserId,
          role: newRole,
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(extractApiError(data, "Failed to update role."));
      }

      setUsersList((prev) =>
        prev.map((u) => (u.id === targetUserId ? { ...u, role: newRole } : u))
      );
      setActionFeedback({
        type: "success",
        text: data.message || `Role updated successfully.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error updating role.";
      setActionFeedback({ type: "error", text: msg });
    } finally {
      setUpdatingUserId(null);
    }
  };

  // Filtered submissions
  const filteredSubmissions = useMemo(() => {
    return submissions.filter((sub) => {
      // Status filter
      if (statusFilter !== "ALL" && sub.status !== statusFilter) return false;
      // Department filter
      if (departmentFilter !== "ALL" && sub.department !== departmentFilter) return false;
      // Medium filter
      if (mediumFilter !== "ALL" && sub.medium !== mediumFilter) return false;
      // Search Query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesCourse = sub.courseCode.toLowerCase().includes(q);
        const matchesTitle = sub.title.toLowerCase().includes(q);
        const matchesDept = sub.department.toLowerCase().includes(q);
        const matchesSubmitter =
          Boolean(sub.submittedBy?.name.toLowerCase().includes(q)) ||
          Boolean(sub.submittedBy?.email.toLowerCase().includes(q));
        if (!matchesCourse && !matchesTitle && !matchesDept && !matchesSubmitter) return false;
      }
      return true;
    });
  }, [submissions, statusFilter, departmentFilter, mediumFilter, searchQuery]);

  // Filtered users
  const filteredUsers = useMemo(() => {
    if (!userSearchQuery.trim()) return usersList;
    const q = userSearchQuery.toLowerCase();
    return usersList.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.department.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
    );
  }, [usersList, userSearchQuery]);

  // Server-backed counts & memoized tab badges (zero redundant render-loop filters)
  const pendingCount = statusCounts.pending;
  const approvedCount = statusCounts.approved;
  const rejectedCount = statusCounts.rejected;
  const totalSubmissionsCount = statusCounts.total;

  const openRequestsCount = useMemo(
    () => materialRequests.reduce((n, r) => n + (r.status === "OPEN" ? 1 : 0), 0),
    [materialRequests]
  );
  const openReportsCount = useMemo(
    () => resourceReports.reduce((n, r) => n + (r.status === "OPEN" ? 1 : 0), 0),
    [resourceReports]
  );

  const activeStatusTotal =
    statusFilter === "PENDING_REVIEW"
      ? pendingCount
      : statusFilter === "APPROVED"
        ? approvedCount
        : statusFilter === "REJECTED"
          ? rejectedCount
          : totalSubmissionsCount;

  if (loadingAuth) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex flex-col justify-between">
        <Navbar />
        <div className="flex-1 flex flex-col items-center justify-center p-8">
          <Loader2 className="w-8 h-8 text-[#00875A] animate-spin mb-3" />
          <p className="text-xs text-slate-500 font-medium">Verifying faculty authorization...</p>
        </div>
        <Footer />
      </div>
    );
  }

  // CASE 1: Not logged in
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex flex-col justify-between">
        <Navbar />
        <main className="flex-1 max-w-xl mx-auto px-4 py-20 text-center">
          <div className="w-16 h-16 rounded-3xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto mb-6 shadow-xs">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mb-3">
            Authentication Required
          </h1>
          <p className="text-sm text-slate-600 mb-8 leading-relaxed">
            Please sign in with your faculty or staff account to access the Academic Moderation & Quality Portal.
          </p>
          <Link
            href="/login?callbackUrl=/moderation"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-[#00875A] hover:bg-[#00734c] text-white text-sm font-semibold transition-all shadow-sm"
          >
            <span>Log In to Access</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </main>
        <Footer />
      </div>
    );
  }

  // CASE 2: Logged in, but NOT Moderator or Admin -> Branded 403 Card
  const isAuthorized = currentUser.role === "MODERATOR" || currentUser.role === "ADMIN";
  if (!isAuthorized) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex flex-col justify-between">
        <Navbar />
        <main className="flex-1 max-w-xl mx-auto px-4 py-16 text-center">
          <div className="bg-white border border-rose-200 rounded-3xl p-8 sm:p-10 shadow-[0_4px_24px_rgba(0,0,0,0.04)] relative overflow-hidden">
            <div className="absolute top-0 inset-x-0 h-1.5 bg-gradient-to-r from-rose-500 via-amber-500 to-rose-500" />
            
            <div className="w-16 h-16 rounded-3xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto mb-6 shadow-xs">
              <ShieldAlert className="w-8 h-8" />
            </div>

            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-100 text-rose-800 text-xs font-bold uppercase tracking-wider mb-4">
              <span>HTTP 403 — Forbidden</span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mb-3">
              Access Restricted
            </h1>

            <p className="text-sm text-slate-600 mb-6 leading-relaxed">
              You are currently signed in as <span className="font-semibold text-slate-900">{currentUser.name}</span> with role{" "}
              <span className="font-semibold text-rose-700 uppercase bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                {currentUser.role}
              </span>. This portal is strictly restricted to Faculty Academic Moderators and System Administrators.
            </p>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-left text-xs text-slate-500 space-y-1.5 mb-8">
              <div className="font-semibold text-slate-700">Need Moderator Access?</div>
              <div>
                Faculty members and department representatives can contact the engineering administrator to request review credentials.
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <Link
                href="/profile"
                className="w-full sm:w-auto px-6 py-3 rounded-2xl bg-[#00875A] hover:bg-[#00734c] text-white text-xs sm:text-sm font-semibold transition-all shadow-xs inline-flex items-center justify-center gap-2"
              >
                <span>Return to Student Profile</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/"
                className="w-full sm:w-auto px-5 py-3 rounded-2xl border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs sm:text-sm font-semibold transition-all"
              >
                Go to Homepage
              </Link>
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  // CASE 3: Authorized Staff (MODERATOR or ADMIN)
  const isAdmin = currentUser.role === "ADMIN";

  return (
    <div className="min-h-screen bg-[#FAFAFA] flex flex-col justify-between">
      <Navbar />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        {/* Top Header */}
        <div className="bg-white border border-slate-200/90 rounded-3xl p-6 sm:p-8 shadow-xs mb-8">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className="w-8 h-8 rounded-xl bg-[#0C3B2E] text-white flex items-center justify-center shadow-xs">
                  <ShieldCheck className="w-5 h-5 text-emerald-400" />
                </span>
                <span className="text-xs font-bold uppercase tracking-wider text-[#00875A]">
                  Faculty Quality Assurance
                </span>
                <span
                  className={`text-[11px] font-extrabold uppercase px-2.5 py-0.5 rounded-full border ${
                    isAdmin
                      ? "bg-purple-50 text-purple-700 border-purple-200"
                      : "bg-emerald-50 text-emerald-700 border-emerald-200"
                  }`}
                >
                  {isAdmin ? "System Administrator" : "Academic Moderator"}
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-brand-forest tracking-tight">
                Academic Moderation Portal
              </h1>
              <p className="mt-1 text-xs sm:text-sm text-slate-600 max-w-2xl">
                Review submitted PDF materials and YouTube video tutorials to guarantee high academic standard across all 5 engineering departments.
              </p>
            </div>

            {/* Quick Status Pill Bar */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void fetchSubmissions(statusFilter, queueOffset)}
                disabled={queueLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 text-slate-700 hover:text-slate-900 hover:bg-slate-50 text-xs font-semibold transition-colors cursor-pointer"
                title="Refresh queue"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${queueLoading ? "animate-spin" : ""}`} />
                <span>Refresh</span>
              </button>

              <div className="h-6 w-px bg-slate-200" />

              <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
                <span className="inline-flex items-center gap-1 text-amber-800 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200/80 font-semibold">
                  <Clock className="w-3.5 h-3.5 text-amber-600" />
                  <span>{pendingCount} Pending</span>
                </span>
              </div>
            </div>
          </div>

          {/* Action Feedback Toast */}
          {actionFeedback && (
            <div
              role="status"
              className={`mt-4 p-3.5 rounded-2xl border text-xs sm:text-sm font-medium flex items-center justify-between gap-3 animate-ui-fade ${
                actionFeedback.type === "success"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-rose-50 border-rose-200 text-rose-800"
              }`}
            >
              <div className="flex items-center gap-2">
                {actionFeedback.type === "success" ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{actionFeedback.text}</span>
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => setActionFeedback(null)}
                className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-black/5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Top Portal Navigation Tabs */}
          <div className="mt-8 pt-6 border-t border-slate-100 flex items-center gap-2 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setActivePortalTab("queue")}
              className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-colors cursor-pointer flex items-center gap-2 shrink-0 ${
                activePortalTab === "queue"
                  ? "bg-brand-forest text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <FileText className="w-4 h-4" />
              <span>Review Queue</span>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${
                  activePortalTab === "queue"
                    ? "bg-brand-emerald text-white"
                    : "bg-slate-200 text-slate-700"
                }`}
              >
                {totalSubmissionsCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActivePortalTab("requests")}
              className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-colors cursor-pointer flex items-center gap-2 shrink-0 ${
                activePortalTab === "requests"
                  ? "bg-brand-forest text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>Student Requests</span>
              {requestsLoaded && (
                <span
                  className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${
                    activePortalTab === "requests"
                      ? "bg-brand-emerald text-white"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {openRequestsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActivePortalTab("reports")}
              className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-colors cursor-pointer flex items-center gap-2 shrink-0 ${
                activePortalTab === "reports"
                  ? "bg-brand-forest text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <Flag className="w-4 h-4" />
              <span>Issue Reports</span>
              {reportsLoaded && (
                <span
                  className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${
                    activePortalTab === "reports"
                      ? "bg-brand-emerald text-white"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {openReportsCount}
                </span>
              )}
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setActivePortalTab("users")}
                className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-colors cursor-pointer flex items-center gap-2 shrink-0 ${
                  activePortalTab === "users"
                    ? "bg-brand-forest text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                }`}
              >
                <Users className="w-4 h-4" />
                <span>User Role Management</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 font-extrabold uppercase">
                  Admin
                </span>
              </button>
            )}
          </div>
        </div>

        {/* TAB 1: REVIEW QUEUE */}
        {activePortalTab === "queue" && (
          <div className="space-y-6">
            {/* Filter & Search Bar */}
            <div className="bg-surface border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-xs">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                {/* Status Sub-Filters */}
                <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0 no-scrollbar">
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter("PENDING_REVIEW");
                      setQueueOffset(0);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
                      statusFilter === "PENDING_REVIEW"
                        ? "bg-amber-100 text-amber-900 border border-amber-300 font-extrabold shadow-2xs"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    <span>Pending Review</span>
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-200/80 text-[10px] leading-none">
                      {pendingCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter("APPROVED");
                      setQueueOffset(0);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
                      statusFilter === "APPROVED"
                        ? "bg-emerald-100 text-emerald-900 border border-emerald-300 font-extrabold shadow-2xs"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    <span>Approved</span>
                    <span className="px-1.5 py-0.5 rounded-full bg-emerald-200/80 text-[10px] leading-none">
                      {approvedCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter("REJECTED");
                      setQueueOffset(0);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
                      statusFilter === "REJECTED"
                        ? "bg-rose-100 text-rose-900 border border-rose-300 font-extrabold shadow-2xs"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    <span>Rejected</span>
                    <span className="px-1.5 py-0.5 rounded-full bg-rose-200/80 text-[10px] leading-none">
                      {rejectedCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter("ALL");
                      setQueueOffset(0);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                      statusFilter === "ALL"
                        ? "bg-slate-800 text-white shadow-2xs"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    All ({totalSubmissionsCount})
                  </button>
                </div>

                {/* Search & Department Filters */}
                <div className="flex flex-col sm:flex-row items-center gap-3 w-full lg:w-auto">
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      aria-label="Search review queue by course code, title, or submitter"
                      placeholder="Search course, title, or submitter..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-brand-emerald/15 focus:border-brand-emerald"
                    />
                  </div>

                  <select
                    aria-label="Filter queue by department"
                    value={departmentFilter}
                    onChange={(e) => setDepartmentFilter(e.target.value)}
                    className="w-full sm:w-auto px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 bg-surface focus:outline-none focus:ring-2 focus:ring-brand-emerald/15 focus:border-brand-emerald"
                  >
                    <option value="ALL">All Departments</option>
                    {DEPARTMENTS.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Filter queue by media format"
                    value={mediumFilter}
                    onChange={(e) => setMediumFilter(e.target.value as "ALL" | "PDF" | "YOUTUBE")}
                    className="w-full sm:w-auto px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 bg-surface focus:outline-none focus:ring-2 focus:ring-brand-emerald/15 focus:border-brand-emerald"
                  >
                    <option value="ALL">All Media</option>
                    <option value="PDF">PDF Documents</option>
                    <option value="YOUTUBE">YouTube Videos</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Submissions List */}
            {queueLoading ? (
              <div className="bg-white border border-slate-200 rounded-3xl p-16 text-center">
                <Loader2 className="w-8 h-8 text-[#00875A] animate-spin mx-auto mb-3" />
                <p className="text-xs text-slate-500 font-medium">Loading queue submissions...</p>
              </div>
            ) : filteredSubmissions.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-3xl p-16 text-center">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                  <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                </div>
                <h3 className="text-base font-bold text-slate-900 mb-1">Queue is clear</h3>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  No submissions match the current status filter. Check other filters or wait for student uploads.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {filteredSubmissions.map((sub) => (
                  <div
                    key={sub.id}
                    className="bg-white border border-slate-200/90 hover:border-slate-300 rounded-2xl p-5 shadow-xs transition-all flex flex-col justify-between"
                  >
                    <div>
                      {/* Top Badges */}
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                              sub.medium === "YOUTUBE"
                                ? "bg-red-50 text-red-700 border border-red-200/80"
                                : "bg-emerald-50 text-emerald-800 border border-emerald-200/80"
                            }`}
                          >
                            {sub.medium === "YOUTUBE" ? (
                              <YoutubeIcon className="w-3.5 h-3.5 text-red-600" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 text-emerald-600" />
                            )}
                            <span>{sub.medium === "YOUTUBE" ? "YouTube Video" : "PDF Document"}</span>
                          </span>

                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-extrabold uppercase">
                            {sub.courseCode}
                          </span>
                        </div>

                        {/* Status Badge */}
                        <span
                          className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border ${
                            sub.status === "APPROVED"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : sub.status === "REJECTED"
                              ? "bg-rose-50 text-rose-700 border-rose-200"
                              : "bg-amber-50 text-amber-800 border-amber-200"
                          }`}
                        >
                          {sub.status === "APPROVED"
                            ? "Approved"
                            : sub.status === "REJECTED"
                            ? "Rejected"
                            : "Pending Review"}
                        </span>
                      </div>

                      {/* Title & Metadata */}
                      <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-snug mb-1.5">
                        {sub.title}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 mb-3">
                        <span>{sub.department}</span>
                        <span>•</span>
                        <span>{sub.level}</span>
                        <span>•</span>
                        <span>{sub.semester}</span>
                        <span>•</span>
                        <span>{sub.type}</span>
                      </div>

                      {/* Submitter Attribution Row */}
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50/90 border border-slate-100 mb-3">
                        <div className="flex items-center gap-2 min-w-0">
                          {sub.submittedBy?.avatar ? (
                            <Image
                              src={sub.submittedBy.avatar}
                              alt={sub.submittedBy.name}
                              width={24}
                              height={24}
                              unoptimized
                              className="w-6 h-6 rounded-full object-cover bg-white border border-slate-200 shrink-0"
                            />
                          ) : (
                            <div className="w-6 h-6 rounded-full bg-emerald-100 text-[#0C3B2E] text-[10px] font-extrabold flex items-center justify-center shrink-0">
                              {(sub.submittedBy?.name?.[0] || "S").toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0 leading-tight">
                            <div className="text-[11px] font-bold text-slate-800 truncate">
                              {sub.submittedBy ? sub.submittedBy.name : `User ${sub.userId.slice(0, 10)}`}
                              {sub.submittedBy?.level && (
                                <span className="ml-1.5 font-semibold text-slate-500">
                                  ({sub.submittedBy.level})
                                </span>
                              )}
                            </div>
                            {sub.submittedBy?.email && (
                              <div className="text-[10px] text-slate-500 truncate">
                                {sub.submittedBy.email}
                              </div>
                            )}
                          </div>
                        </div>

                        {sub.createdAt && (
                          <span className="text-[10px] font-medium text-slate-400 shrink-0">
                            {new Date(sub.createdAt).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })}
                          </span>
                        )}
                      </div>

                      {/* YouTube Thumbnail Preview if applicable */}
                      {sub.medium === "YOUTUBE" && sub.youtubeVideoId && (
                        <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-slate-900 mb-3 group">
                          <Image
                            src={`https://img.youtube.com/vi/${sub.youtubeVideoId}/hqdefault.jpg`}
                            alt="YouTube Thumbnail"
                            fill
                            unoptimized
                            className="object-cover"
                          />
                          <a
                            href={sub.youtubeUrl || `https://www.youtube.com/watch?v=${sub.youtubeVideoId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="absolute inset-0 bg-black/30 flex items-center justify-center group-hover:bg-black/40 transition-colors"
                          >
                            <div className="w-10 h-10 rounded-full bg-red-600 text-white flex items-center justify-center shadow-lg group-hover:scale-105 transition-transform">
                              <Play className="w-4 h-4 fill-white ml-0.5" />
                            </div>
                          </a>
                        </div>
                      )}

                      {/* Description if present */}
                      {sub.description && (
                        <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-100 mb-3 line-clamp-2">
                          {sub.description}
                        </p>
                      )}

                      {/* Rejection notice if status is REJECTED */}
                      {sub.status === "REJECTED" && sub.rejectionReason && (
                        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs mb-3">
                          <div className="font-bold flex items-center gap-1 mb-0.5">
                            <XCircle className="w-3.5 h-3.5 text-rose-600" />
                            <span>Rejection Feedback:</span>
                          </div>
                          <div>{sub.rejectionReason}</div>
                          {sub.reviewedBy && (
                            <div className="text-[10px] text-rose-600/80 mt-1">
                              Reviewed by: {sub.reviewedBy}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Reviewer info if approved */}
                      {sub.status === "APPROVED" && sub.reviewedBy && (
                        <div className="text-[10px] text-slate-400 mb-3">
                          Approved by: {sub.reviewedBy}
                        </div>
                      )}
                    </div>

                    {/* Bottom Action Footer */}
                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                      {/* Inspect File Link */}
                      {sub.medium === "PDF" ? (
                        <Link
                          href={`/resources/${encodeURIComponent(sub.id)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00875A] hover:text-[#00734c] transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Inspect Document</span>
                        </Link>
                      ) : (
                        <a
                          href={sub.youtubeUrl || sub.fileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00875A] hover:text-[#00734c] transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Inspect Video</span>
                        </a>
                      )}

                      {/* Direct Card Actions (Approve / Reject) */}
                      <div className="flex items-center gap-2">
                        {sub.status !== "REJECTED" && (
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingItem(sub);
                              setRejectionReasonText("");
                            }}
                            disabled={isProcessingAction}
                            className="px-3 py-1.5 rounded-xl border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        )}

                        {sub.status !== "APPROVED" && (
                          <button
                            type="button"
                            onClick={() => handleApprove(sub.id)}
                            disabled={isProcessingAction}
                            className="px-3 py-1.5 rounded-xl bg-[#00875A] hover:bg-[#00734c] text-white text-xs font-bold transition-all shadow-xs cursor-pointer inline-flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {activeStatusTotal > QUEUE_PAGE_SIZE && (
              <div className="flex items-center justify-between gap-4 pt-4 border-t border-slate-200 text-xs text-slate-600">
                <span>
                  Showing {queueOffset + 1}–{Math.min(queueOffset + submissions.length, activeStatusTotal)} of{" "}
                  <strong className="text-slate-900">{activeStatusTotal}</strong>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={queueOffset === 0 || queueLoading}
                    onClick={() => setQueueOffset((prev) => Math.max(0, prev - QUEUE_PAGE_SIZE))}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={queueOffset + QUEUE_PAGE_SIZE >= activeStatusTotal || queueLoading}
                    onClick={() => setQueueOffset((prev) => prev + QUEUE_PAGE_SIZE)}
                    className="px-3.5 py-2 rounded-xl bg-brand-emerald hover:bg-brand-emerald-hover text-white font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB: STUDENT MATERIAL REQUESTS */}
        {activePortalTab === "requests" && (
          <div className="bg-white border border-slate-200/90 rounded-3xl p-6 sm:p-8 shadow-xs">
            <div className="flex items-center justify-between gap-4 mb-6">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Student Material Requests</h2>
                <p className="text-xs text-slate-500">
                  Missing past questions, lecture notes, and textbooks requested by engineering students.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void fetchRequests()}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Refresh
              </button>
            </div>

            {requestsLoading ? (
              <div className="p-12 text-center">
                <Loader2 className="w-7 h-7 text-[#00875A] animate-spin mx-auto mb-2" />
                <p className="text-xs text-slate-500">Loading requests...</p>
              </div>
            ) : materialRequests.length === 0 ? (
              <div className="p-12 text-center border border-dashed border-slate-200 rounded-2xl">
                <p className="text-sm font-semibold text-slate-700">No open material requests</p>
                <p className="text-xs text-slate-400 mt-1">
                  Student requests submitted from the Resources page will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {materialRequests.map((req) => (
                  <div
                    key={req.id}
                    className="p-4 rounded-2xl border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className="px-2 py-0.5 rounded-md bg-[#0C3B2E] text-white font-mono text-xs font-bold">
                          {req.courseCode}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-semibold">
                          {req.department} &bull; {req.level}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 text-xs font-semibold">
                          {req.type}
                        </span>
                        <span
                          className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                            req.status === "FULFILLED"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                      {req.details && (
                        <p className="text-xs text-slate-600 mt-1">{req.details}</p>
                      )}
                      <div className="text-[11px] text-slate-400 mt-1">
                        Requested by {req.requesterName || "Student"} &bull;{" "}
                        {new Date(req.createdAt).toLocaleDateString()}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        handleToggleRequestStatus(
                          req.id,
                          req.status === "OPEN" ? "FULFILLED" : "OPEN"
                        )
                      }
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                        req.status === "OPEN"
                          ? "bg-[#00875A] hover:bg-[#00734c] text-white"
                          : "border border-slate-200 text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      {req.status === "OPEN" ? "Mark Fulfilled" : "Reopen"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB: ISSUE REPORTS */}
        {activePortalTab === "reports" && (
          <div className="bg-white border border-slate-200/90 rounded-3xl p-6 sm:p-8 shadow-xs">
            <div className="flex items-center justify-between gap-4 mb-6">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Flagged Resource Issues</h2>
                <p className="text-xs text-slate-500">
                  Broken files, illegible scans, or wrong course metadata reported by students.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void fetchReports()}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Refresh
              </button>
            </div>

            {reportsLoading ? (
              <div className="p-12 text-center">
                <Loader2 className="w-7 h-7 text-[#00875A] animate-spin mx-auto mb-2" />
                <p className="text-xs text-slate-500">Loading reports...</p>
              </div>
            ) : resourceReports.length === 0 ? (
              <div className="p-12 text-center border border-dashed border-slate-200 rounded-2xl">
                <p className="text-sm font-semibold text-slate-700">No reported resource issues</p>
                <p className="text-xs text-slate-400 mt-1">
                  All published library materials are clear of student issue flags.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {resourceReports.map((rep) => (
                  <div
                    key={rep.id}
                    className="p-4 rounded-2xl border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className="px-2 py-0.5 rounded-md bg-[#0C3B2E] text-white font-mono text-xs font-bold">
                          {rep.courseCode}
                        </span>
                        <span className="text-sm font-bold text-slate-900">
                          {rep.resourceTitle}
                        </span>
                        <span
                          className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                            rep.status === "RESOLVED"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-rose-100 text-rose-800"
                          }`}
                        >
                          {rep.status}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-rose-700">{rep.reason}</p>
                      {rep.details && (
                        <p className="text-xs text-slate-600 mt-0.5">{rep.details}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Link
                        href={`/resources/${encodeURIComponent(rep.resourceId)}`}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Inspect
                      </Link>
                      {rep.status === "OPEN" && (
                        <button
                          type="button"
                          onClick={() => handleResolveReport(rep.id)}
                          className="px-3.5 py-1.5 rounded-xl bg-brand-emerald hover:bg-brand-emerald-hover text-white text-xs font-bold cursor-pointer"
                        >
                          Mark Resolved
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: USER ROLE MANAGEMENT (ADMIN ONLY) */}
        {activePortalTab === "users" && isAdmin && (
          <UserManagementTab
            users={filteredUsers}
            currentUser={currentUser}
            loading={usersLoading}
            searchQuery={userSearchQuery}
            onSearchChange={setUserSearchQuery}
            updatingUserId={updatingUserId}
            onRoleChange={handleRoleChange}
          />
        )}
      </main>

      {/* REJECTION REASON MODAL */}
      {rejectingItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reject-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRejectingItem(null);
          }}
        >
          <div className="bg-surface border border-slate-200 rounded-3xl p-6 sm:p-8 max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-[var(--shadow-modal)] animate-ui-scale">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <span className="text-[11px] font-extrabold uppercase px-2 py-0.5 rounded bg-rose-100 text-rose-800">
                  Moderator Action
                </span>
                <h3
                  id="reject-modal-title"
                  className="text-lg font-bold text-brand-forest mt-1"
                >
                  Reject Resource Submission
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close rejection dialog"
                onClick={() => setRejectingItem(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 mb-4">
              Please specify the rejection rationale for{" "}
              <strong className="text-slate-900">{rejectingItem.title}</strong> (
              {rejectingItem.courseCode}). This will be displayed to the student so they can correct and resubmit.
            </p>

            {/* Quick preset selector */}
            <div className="mb-4">
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1.5">
                Quick Select Common Reasons:
              </label>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_REJECTION_REASONS.map((preset) => (
                  <button
                    type="button"
                    key={preset}
                    onClick={() => setRejectionReasonText(preset)}
                    className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors text-left"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {/* Textarea */}
            <div className="mb-6">
              <label
                htmlFor="rejection-reason-textarea"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Specific Feedback to Contributor <span className="text-rose-500">*</span>
              </label>
              <textarea
                id="rejection-reason-textarea"
                rows={3}
                required
                value={rejectionReasonText}
                onChange={(e) => setRejectionReasonText(e.target.value)}
                placeholder="e.g. Scanned pages are upside down and illegible from chapter 3 onward..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-medium placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
              />
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setRejectingItem(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReject}
                disabled={isProcessingAction || !rejectionReasonText.trim()}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold transition-all shadow-xs cursor-pointer inline-flex items-center gap-1.5"
              >
                {isProcessingAction && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm Rejection</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <Footer />
    </div>
  );
}

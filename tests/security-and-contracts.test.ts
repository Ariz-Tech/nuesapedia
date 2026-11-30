import test from "node:test";
import assert from "node:assert/strict";

// Ensure isolated dev memory store is used for unit tests without touching external Postgres
delete process.env.DATABASE_URL;
process.env.SESSION_SECRET =
  "test-only-high-entropy-session-secret-key-minimum-32-chars!!";
process.env.ADMIN_EMAILS = "dean@fuoye.edu.ng";

import {
  hashPassword,
  verifyPassword,
  createSessionToken,
  verifySessionToken,
  generateResetToken,
} from "@/lib/auth";
import {
  extractApiError,
  validatePassword,
  getSafeRedirectPath,
  formatBytes,
  extractYouTubeId,
  extractYoutubeId,
  parseSizeToBytes,
  isSafeStorageKey,
} from "@/lib/api-helpers";
import { DEPARTMENTS, getDepartmentBySlug, resolveDepartment } from "@/lib/departments";
import {
  createUser,
  updateUserPassword,
  updateUserRole,
  createPasswordResetToken,
  consumePasswordResetToken,
} from "@/lib/db/users";
import {
  canAccessSubmission,
  createSubmission,
  countUserUploadingSubmissions,
  deleteSubmissionWithChecks,
  getApprovedCourses,
  getModerationStatusCounts,
  mapSubmissionRow,
  updateSubmissionStatus,
  pruneStaleUploads,
} from "@/lib/db/submissions";
import { addSavedResource, getSavedResources } from "@/lib/db/saved";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { normalizeDbError } from "@/lib/db/pool";

test("Password hashing & constant-time verification", async () => {
  const hash = await hashPassword("Thermo2026");
  assert.ok(hash.includes(":"), "Expected salt:derivedKey format");
  assert.equal(await verifyPassword("Thermo2026", hash), true);
  assert.equal(await verifyPassword("WrongPass123", hash), false);
  assert.equal(await verifyPassword("Thermo2026", "malformed"), false);
});

test("Session tokens bind sessionVersion and reject tampering", () => {
  const token = createSessionToken({
    userId: "usr_123",
    email: "student@fuoye.edu.ng",
    role: "STUDENT",
    sessionVersion: 3,
  });

  const verified = verifySessionToken(token);
  assert.ok(verified);
  assert.equal(verified.userId, "usr_123");
  assert.equal(verified.sessionVersion, 3);

  const tampered = `${token.split(".")[0]}.forgedsignature`;
  assert.equal(verifySessionToken(tampered), null);
});

test("ADMIN_EMAILS bootstrap persists ADMIN role and role/password changes bump sessionVersion", async () => {
  const admin = await createUser({
    name: "Faculty Dean",
    email: "dean@fuoye.edu.ng",
    password: await hashPassword("StrongPass1"),
    department: "Civil Engineering",
    level: "500L",
    avatar: "https://api.dicebear.com/7.x/bottts/svg?seed=Dean",
  });
  assert.equal(admin.role, "ADMIN");
  assert.equal(admin.sessionVersion, 1);

  const promoted = await updateUserRole(admin.id, "MODERATOR");
  assert.ok(promoted);
  assert.equal(promoted.role, "MODERATOR");
  assert.equal(
    promoted.sessionVersion,
    2,
    "Changing role must bump sessionVersion to invalidate prior cookies"
  );

  const afterPw = await updateUserPassword(
    admin.id,
    await hashPassword("NewStrong2")
  );
  assert.ok(afterPw);
  assert.equal(afterPw.sessionVersion, 3);
});

test("Password reset tokens are single-use and revoke active sessions", async () => {
  const student = await createUser({
    name: "Adaeze",
    email: "adaeze@fuoye.edu.ng",
    password: await hashPassword("InitialPass1"),
    department: "Mechanical Engineering",
    level: "300L",
    avatar: "https://api.dicebear.com/7.x/lorelei/svg?seed=Ada",
  });

  const { rawToken, tokenHash } = generateResetToken();
  assert.equal(rawToken.length, 64);
  assert.notEqual(rawToken, tokenHash);

  await createPasswordResetToken(student.id, tokenHash, 15);

  const newHash = await hashPassword("ResetPass99");
  const consumed = await consumePasswordResetToken(tokenHash, newHash);
  assert.ok(consumed);
  assert.equal(consumed.sessionVersion, student.sessionVersion + 1);
  assert.equal(await verifyPassword("ResetPass99", consumed.password), true);

  // Replay must fail
  const replayed = await consumePasswordResetToken(tokenHash, newHash);
  assert.equal(replayed, null);
});

test("Issuing a new reset token invalidates the previous unused token", async () => {
  const student = await createUser({
    name: "Bello",
    email: "bello@fuoye.edu.ng",
    password: await hashPassword("InitialPass2"),
    department: "Civil Engineering",
    level: "200L",
    avatar: "https://api.dicebear.com/7.x/lorelei/svg?seed=Bel",
  });

  const first = generateResetToken();
  await createPasswordResetToken(student.id, first.tokenHash, 15);

  const second = generateResetToken();
  await createPasswordResetToken(student.id, second.tokenHash, 15);

  // The superseded token can no longer be consumed...
  const superseded = await consumePasswordResetToken(
    first.tokenHash,
    await hashPassword("NewPass123")
  );
  assert.equal(superseded, null);

  // ...but the most recently issued token still works.
  const consumed = await consumePasswordResetToken(
    second.tokenHash,
    await hashPassword("NewPass123")
  );
  assert.ok(consumed);
});

test("Moderation boundary & deletion protection on submissions", async () => {
  const pending = await createSubmission({
    id: "sub_pending_1",
    userId: "usr_owner",
    title: "Fluid Mechanics Notes",
    courseCode: "MEE 301",
    department: "Mechanical Engineering",
    level: "300L",
    semester: "First Semester",
    type: "Lecture Note",
    medium: "PDF",
    r2Key: "uploads/mech/MEE301/sub_pending_1_notes.pdf",
    status: "PENDING_REVIEW",
  });

  // Never persists expiring S3 URLs; always canonicalizes to /view
  assert.equal(pending.fileUrl, "/api/resources/sub_pending_1/view");

  // Even legacy DB rows with expired S3 URLs are healed on read
  const healed = mapSubmissionRow({
    id: "sub_legacy",
    user_id: "usr_owner",
    title: "Old Row",
    course_code: "CVE 201",
    department: "Civil Engineering",
    level: "200L",
    medium: "PDF",
    r2_key: "uploads/civil/CVE201/old.pdf",
    file_url: "https://expired-r2-presigned.example.com/old.pdf?X-Amz-Expires=3600",
    status: "APPROVED",
  });
  assert.equal(healed.fileUrl, "/api/resources/sub_legacy/view");

  // Access control checks
  assert.equal(canAccessSubmission(pending, null), false);
  assert.equal(
    canAccessSubmission(pending, { userId: "usr_stranger", role: "STUDENT" }),
    false
  );
  assert.equal(
    canAccessSubmission(pending, { userId: "usr_owner", role: "STUDENT" }),
    true
  );
  assert.equal(
    canAccessSubmission(pending, { userId: "usr_mod", role: "MODERATOR" }),
    true
  );

  // Approved resources cannot be deleted by contributors
  const approved = await createSubmission({
    id: "sub_approved_1",
    userId: "usr_owner",
    title: "Approved Exam PQ",
    courseCode: "MEE 301",
    department: "Mechanical Engineering",
    level: "300L",
    semester: "First Semester",
    type: "Past Question",
    medium: "PDF",
    r2Key: "uploads/mech/MEE301/sub_approved_1_pq.pdf",
    status: "APPROVED",
  });

  const studentDelete = await deleteSubmissionWithChecks(
    { userId: "usr_owner", role: "STUDENT" },
    approved.id
  );
  assert.equal(studentDelete.deleted, false);
  assert.equal(studentDelete.reason, "ALREADY_APPROVED");

  const modDelete = await deleteSubmissionWithChecks(
    { userId: "usr_mod", role: "MODERATOR" },
    approved.id
  );
  assert.equal(modDelete.deleted, true);

  // Rejection preserves r2Key for audit/appeal and stores rejectionReason
  const rejected = await updateSubmissionStatus(
    pending.id,
    "REJECTED",
    "Admin Reviewer",
    "Corrupted scan pages",
    "usr_mod"
  );
  assert.ok(rejected);
  assert.equal(rejected.status, "REJECTED");
  assert.equal(rejected.r2Key, "uploads/mech/MEE301/sub_pending_1_notes.pdf");
  assert.equal(rejected.rejectionReason, "Corrupted scan pages");
});

test("API contract helpers prevent [object Object], weak passwords, and open redirects", () => {
  assert.equal(
    extractApiError({
      success: false,
      error: { code: "INVALID_TOKEN", message: "Reset link expired." },
    }),
    "Reset link expired."
  );
  assert.equal(
    extractApiError({ success: false, error: "Legacy error string" }),
    "Legacy error string"
  );

  assert.equal(validatePassword("123456").valid, false);
  assert.equal(validatePassword("abcdefgh").valid, false);
  assert.equal(validatePassword("Engineer2026").valid, true);

  assert.equal(getSafeRedirectPath("/moderation"), "/moderation");
  assert.equal(getSafeRedirectPath("https://evil.example.com"), "/profile");
  assert.equal(getSafeRedirectPath("//evil.example.com"), "/profile");
  assert.equal(getSafeRedirectPath("/login"), "/profile");
  assert.equal(formatBytes(2 * 1024 * 1024), "2.00 MB");
});

test("isSafeStorageKey blocks literal and URL-encoded path traversal attacks", () => {
  // Valid storage keys
  assert.equal(
    isSafeStorageKey("uploads/civil/CVE201/sub_123_notes.pdf"),
    true
  );
  assert.equal(
    isSafeStorageKey("uploads/mech/MEE301/sub_abc_exam.pdf"),
    true
  );

  // Literal traversal & path manipulation
  assert.equal(isSafeStorageKey("uploads/../etc/passwd"), false);
  assert.equal(isSafeStorageKey("uploads/..\\secret.pdf"), false);
  assert.equal(isSafeStorageKey("uploads/dir/../../secret.pdf"), false);
  assert.equal(isSafeStorageKey("uploads/secret\\file.pdf"), false);
  assert.equal(isSafeStorageKey("uploads/./file.pdf"), false);

  // Single URL-encoded traversal (%2e is '.', %2f is '/', %5c is '\')
  assert.equal(isSafeStorageKey("uploads/%2e%2e/secret.pdf"), false);
  assert.equal(isSafeStorageKey("uploads/%2e%2e%2fsecret.pdf"), false);
  assert.equal(isSafeStorageKey("uploads/..%2fsecret.pdf"), false);
  assert.equal(isSafeStorageKey("uploads/%2e%2e%5csecret.pdf"), false);
  assert.equal(isSafeStorageKey("uploads/test%5csecret.pdf"), false);

  // Double URL-encoded traversal (%252e is double-encoded '.')
  assert.equal(isSafeStorageKey("uploads/%252e%252e/secret.pdf"), false);
  assert.equal(isSafeStorageKey("uploads/%252e%252e%252fsecret.pdf"), false);

  // Null byte injection & invalid prefixes
  assert.equal(isSafeStorageKey("uploads/\0secret.pdf"), false);
  assert.equal(isSafeStorageKey("uploads/%00secret.pdf"), false);
  assert.equal(isSafeStorageKey("/etc/passwd"), false);
  assert.equal(isSafeStorageKey(""), false);
  assert.equal(isSafeStorageKey(null), false);
  assert.equal(isSafeStorageKey(undefined), false);
});

test("Rate limiter enforces threshold within window", async () => {
  const key = `test_rl_${Date.now()}`;
  const r1 = await checkRateLimit(key, { limit: 2, windowMs: 60_000 });
  const r2 = await checkRateLimit(key, { limit: 2, windowMs: 60_000 });
  const r3 = await checkRateLimit(key, { limit: 2, windowMs: 60_000 });

  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, false);
  assert.equal(r3.remaining, 0);
});

test("normalizeDbError flattens AggregateError to prevent React Flight AggregateError(null) crash", () => {
  const agg = Object.assign(
    new AggregateError(
      [
        new Error("connect ECONNREFUSED ::1:5432"),
        new Error("connect ECONNREFUSED 127.0.0.1:5432"),
      ],
      ""
    ),
    { code: "ECONNREFUSED" }
  );

  const normalized = normalizeDbError(agg) as NodeJS.ErrnoException & {
    errors?: unknown;
  };
  assert.equal(normalized instanceof AggregateError, false);
  assert.equal("errors" in normalized, false);
  assert.equal(normalized.code, "ECONNREFUSED");
  assert.match(normalized.message, /ECONNREFUSED 127\.0\.0\.1:5432/);
});

test("pruneStaleUploads purges abandoned sessions older than threshold", async () => {
  const stale = await createSubmission({
    id: "sub_stale_1",
    userId: "usr_owner",
    title: "Stale Upload",
    courseCode: "MEE 201",
    department: "Mechanical Engineering",
    level: "200L",
    semester: "First Semester",
    type: "Lecture Note",
    medium: "PDF",
    r2Key: "uploads/mech/MEE201/stale.pdf",
    status: "UPLOADING",
  });
  // Backdate createdAt to 3 hours ago
  stale.createdAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();

  const prunedKeys = await pruneStaleUploads(120);
  assert.ok(prunedKeys.includes("uploads/mech/MEE201/stale.pdf"));
});

test("deleteSubmissionWithChecks cascades cleanup across saved bookmarks", async () => {
  const sub = await createSubmission({
    id: "sub_to_delete",
    userId: "usr_owner",
    title: "Obsolete PDF",
    courseCode: "CVE 401",
    department: "Civil Engineering",
    level: "400L",
    semester: "First Semester",
    type: "Lecture Note",
    medium: "PDF",
    status: "PENDING_REVIEW",
  });

  await addSavedResource({
    userId: "usr_owner",
    resourceId: sub.id,
    title: sub.title,
    courseCode: sub.courseCode,
    department: sub.department,
    type: sub.type,
  });

  const savedBefore = await getSavedResources("usr_owner");
  assert.ok(savedBefore.some((s) => s.resourceId === sub.id));

  await deleteSubmissionWithChecks({ userId: "usr_owner", role: "STUDENT" }, sub.id);

  const savedAfter = await getSavedResources("usr_owner");
  assert.equal(savedAfter.some((s) => s.resourceId === sub.id), false);
});

test("getClientIp prefers edge headers and uses first IP in x-forwarded-for chain", () => {
  const cfReq = new Request("http://localhost", {
    headers: { "cf-connecting-ip": "197.210.85.12" },
  });
  assert.equal(getClientIp(cfReq), "197.210.85.12");

  const xffReq = new Request("http://localhost", {
    headers: { "x-forwarded-for": "102.89.34.1, 10.0.0.1, 127.0.0.1" },
  });
  assert.equal(getClientIp(xffReq), "102.89.34.1");
});

test("extractYouTubeId and extractYoutubeId resolve standard and edge URLs consistently", () => {
  const standard = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const short = "https://youtu.be/dQw4w9WgXcQ";
  const embed = "https://www.youtube.com/embed/dQw4w9WgXcQ";
  const shorts = "https://www.youtube.com/shorts/dQw4w9WgXcQ";
  const rawId = "dQw4w9WgXcQ";
  const invalid = "https://example.com/not-youtube";

  assert.equal(extractYouTubeId(standard), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeId(short), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeId(embed), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeId(shorts), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeId(rawId), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeId(invalid), null);
  assert.equal(extractYouTubeId(null), null);
  assert.equal(extractYouTubeId(""), null);

  // Alias contract
  assert.equal(extractYoutubeId(standard), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeId(invalid), undefined);
});

test("Department registry and resolution enforce strict naming and slug lookup", () => {
  assert.equal(DEPARTMENTS.length, 5);
  assert.ok(DEPARTMENTS.includes("Civil Engineering"));
  assert.ok(DEPARTMENTS.includes("Mechanical Engineering"));

  const civil = getDepartmentBySlug("civil");
  assert.ok(civil);
  assert.equal(civil.id, "CVE");
  assert.equal(civil.name, "Civil Engineering");

  const resolved = resolveDepartment("cve");
  assert.ok(resolved);
  assert.equal(resolved.slug, "civil");

  assert.equal(getDepartmentBySlug("unknown_dept"), undefined);
});

test("File size parsing and byte calculations handle edge cases", () => {
  assert.equal(parseSizeToBytes("2.5 MB"), 2621440);
  assert.equal(parseSizeToBytes("500 KB"), 512000);
  assert.equal(parseSizeToBytes("1024 B"), 1024);
  assert.equal(parseSizeToBytes("invalid"), null);
  assert.equal(parseSizeToBytes(null), null);
  assert.equal(formatBytes(null), "PDF Document");
  assert.equal(formatBytes(0), "PDF Document");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(1024 * 1024), "1.00 MB");
});

test("Mock R2 storage allows unauthenticated GET for reading and downloading resources", async () => {
  const { mockR2Store } = await import("@/lib/mock-r2-store");
  const { GET: mockR2Get } = await import("@/app/api/uploads/mock-r2/route");

  const testKey = "uploads/test-sample.pdf";
  const dummyBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
  mockR2Store.set(testKey, {
    bytes: dummyBytes,
    sizeBytes: dummyBytes.byteLength,
    uploadedBy: "test-user",
    createdAt: Date.now(),
  });

  const req = new Request(`http://localhost:3000/api/uploads/mock-r2?key=${encodeURIComponent(testKey)}`);
  const res = await mockR2Get(req);

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "application/pdf");
  const body = new Uint8Array(await res.arrayBuffer());
  assert.equal(body.byteLength, 5);
});

test("Material categories do not include Textbook, Lab Manual, or Formula Sheet / Summary", async () => {
  const { MATERIAL_CATEGORIES } = await import("@/lib/constants");
  const categoriesList = MATERIAL_CATEGORIES as readonly string[];
  assert.ok(!categoriesList.includes("Textbook"));
  assert.ok(!categoriesList.includes("Lab Manual"));
  assert.ok(!categoriesList.includes("Formula Sheet / Summary"));
  assert.ok(MATERIAL_CATEGORIES.includes("Lecture Note"));
  assert.ok(MATERIAL_CATEGORIES.includes("Past Question"));
  assert.ok(MATERIAL_CATEGORIES.includes("Video Tutorial"));
});

test("Videos are categorized as Video Tutorial", async () => {
  const { MATERIAL_CATEGORIES } = await import("@/lib/constants");
  assert.equal(MATERIAL_CATEGORIES.includes("Video Tutorial"), true);
});

test("File utilities recognize and validate documents, slides, and presentations", async () => {
  const {
    isAllowedDocumentFilename,
    getMimeTypeForFilename,
    verifyDocumentBytes,
    getFileFormatDisplay,
  } = await import("@/lib/file-utils");

  assert.equal(isAllowedDocumentFilename("lecture1.pdf"), true);
  assert.equal(isAllowedDocumentFilename("handout.docx"), true);
  assert.equal(isAllowedDocumentFilename("handout.doc"), true);
  assert.equal(isAllowedDocumentFilename("slides.pptx"), true);
  assert.equal(isAllowedDocumentFilename("presentation.ppt"), true);
  assert.equal(isAllowedDocumentFilename("notes.txt"), true);
  assert.equal(isAllowedDocumentFilename("malicious.exe"), false);
  assert.equal(isAllowedDocumentFilename("script.sh"), false);

  assert.equal(getMimeTypeForFilename("slides.pptx"), "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  assert.equal(getMimeTypeForFilename("notes.docx"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(getMimeTypeForFilename("handout.pdf"), "application/pdf");

  // PPTX / DOCX Zip signature PK\x03\x04
  const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
  assert.equal(verifyDocumentBytes(zipBytes, "slides.pptx").valid, true);
  assert.equal(verifyDocumentBytes(zipBytes, "notes.docx").valid, true);

  // PDF signature %PDF-
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
  assert.equal(verifyDocumentBytes(pdfBytes, "doc.pdf").valid, true);

  const display = getFileFormatDisplay("week4_lecture.pptx");
  assert.equal(display.isPresentation, true);
  assert.equal(display.extension, "PPTX");
});

test("Cron cleanup enforces fail-closed authorization when CRON_SECRET is set", async () => {
  const { GET: cleanupHandler } = await import("@/app/api/cron/cleanup/route");

  process.env.CRON_SECRET = "super_secure_cron_secret_key_12345";

  // Request without auth header should fail
  const unauthReq = new Request("http://localhost/api/cron/cleanup");
  const unauthRes = await cleanupHandler(unauthReq);
  assert.equal(unauthRes.status, 401);

  // Request with invalid token should fail
  const badAuthReq = new Request("http://localhost/api/cron/cleanup", {
    headers: { authorization: "Bearer wrong_secret" },
  });
  const badAuthRes = await cleanupHandler(badAuthReq);
  assert.equal(badAuthRes.status, 401);

  // Request with valid secret should succeed
  const validReq = new Request("http://localhost/api/cron/cleanup", {
    headers: { authorization: "Bearer super_secure_cron_secret_key_12345" },
  });
  const validRes = await cleanupHandler(validReq);
  assert.equal(validRes.status, 200);

  delete process.env.CRON_SECRET;
});

test("Resource reporting rejects non-existent resources with 404", async () => {
  const { POST: reportHandler } = await import("@/app/api/resources/[id]/report/route");

  const req = new Request("http://localhost/api/resources/non_existent_id/report", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reason: "Broken link or corrupted content" }),
  });

  const res = await reportHandler(req, {
    params: Promise.resolve({ id: "non_existent_id" }),
  });
  assert.equal(res.status, 404);
  const json = await res.json();
  assert.equal(json.error?.code, "NOT_FOUND");
});

test("countUserUploadingSubmissions accurately counts in-flight UPLOADING sessions", async () => {
  const userId = `usr_upload_guard_${Date.now()}`;
  assert.equal(await countUserUploadingSubmissions(userId), 0);

  await createSubmission({
    id: `sub_up_1_${Date.now()}`,
    userId,
    title: "In-flight Upload 1",
    courseCode: "MEE 301",
    department: "Mechanical Engineering",
    level: "300L",
    semester: "First Semester",
    type: "Lecture Note",
    medium: "PDF",
    status: "UPLOADING",
  });
  await createSubmission({
    id: `sub_up_2_${Date.now()}`,
    userId,
    title: "Completed Upload",
    courseCode: "MEE 301",
    department: "Mechanical Engineering",
    level: "300L",
    semester: "First Semester",
    type: "Lecture Note",
    medium: "PDF",
    status: "PENDING_REVIEW",
  });

  assert.equal(await countUserUploadingSubmissions(userId), 1);
});

test("getModerationStatusCounts and getApprovedCourses department pushdown return accurate aggregates", async () => {
  await createSubmission({
    id: `sub_agg_civil_${Date.now()}`,
    userId: "usr_agg",
    title: "Soil Mechanics Notes",
    courseCode: "CVE 305",
    department: "Civil Engineering",
    level: "300L",
    semester: "First Semester",
    type: "Lecture Note",
    medium: "PDF",
    status: "APPROVED",
  });

  const counts = await getModerationStatusCounts();
  assert.ok(counts.approved >= 1);
  assert.equal(counts.total, counts.pending + counts.approved + counts.rejected);

  const civilCourses = await getApprovedCourses("Civil Engineering");
  assert.ok(civilCourses.some((c) => c.code === "CVE 305"));
  assert.ok(
    civilCourses.every((c) => c.department.toLowerCase() === "civil engineering")
  );
});

test("SHA-256 and YouTube deduplication block active duplicates while ignoring rejected/uploading rows", async () => {
  const {
    findDuplicateSubmissionByHash,
    findDuplicateSubmissionByYoutubeId,
  } = await import("@/lib/db/submissions");

  const sampleHash = "a".repeat(64);
  const uploading = await createSubmission({
    id: `sub_dup_up_${Date.now()}`,
    userId: "usr_dup",
    title: "In-flight Duplicate",
    courseCode: "MEE 301",
    department: "Mechanical Engineering",
    level: "300L",
    semester: "First Semester",
    type: "Lecture Note",
    medium: "PDF",
    fileHash: sampleHash,
    status: "UPLOADING",
  });
  // UPLOADING reservations should NOT block other uploads
  assert.equal(await findDuplicateSubmissionByHash(sampleHash), null);
  assert.ok(uploading.id);

  const activePdf = await createSubmission({
    id: `sub_dup_live_${Date.now()}`,
    userId: "usr_dup",
    title: "Verified Thermodynamics Notes",
    courseCode: "MEE 301",
    department: "Mechanical Engineering",
    level: "300L",
    semester: "First Semester",
    type: "Lecture Note",
    medium: "PDF",
    fileHash: sampleHash,
    status: "APPROVED",
  });

  const foundPdf = await findDuplicateSubmissionByHash(sampleHash);
  assert.ok(foundPdf);
  assert.equal(foundPdf.id, activePdf.id);
  assert.equal(foundPdf.status, "APPROVED");
  // Excluding self returns null
  assert.equal(await findDuplicateSubmissionByHash(sampleHash, activePdf.id), null);
  // Invalid hash returns null safely
  assert.equal(await findDuplicateSubmissionByHash("not-a-sha256"), null);

  const ytId = "z9Y8x7W6v5U";
  const activeYt = await createSubmission({
    id: `sub_dup_yt_${Date.now()}`,
    userId: "usr_dup",
    title: "Fluid Dynamics Lecture",
    courseCode: "CVE 304",
    department: "Civil Engineering",
    level: "300L",
    semester: "Second Semester",
    type: "Video Tutorial",
    medium: "YOUTUBE",
    youtubeUrl: `https://www.youtube.com/watch?v=${ytId}`,
    youtubeVideoId: ytId,
    status: "PENDING_REVIEW",
  });

  const foundYt = await findDuplicateSubmissionByYoutubeId(ytId);
  assert.ok(foundYt);
  assert.equal(foundYt.id, activeYt.id);
});

test("Moderation email notifications escape HTML and gracefully operate in dev mode", async () => {
  const {
    sendModerationStatusEmail,
    sendNewSubmissionAlertEmail,
    escapeHtml,
    getModeratorAlertRecipients,
  } = await import("@/lib/email");

  delete process.env.RESEND_API_KEY;
  delete process.env.MODERATOR_ALERT_EMAILS;

  assert.equal(escapeHtml(`<script>alert("x")</script>`), "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");

  const approvedRes = await sendModerationStatusEmail({
    toEmail: "student@fuoye.edu.ng",
    userName: "Adaeze",
    resourceId: "sub_123",
    resourceTitle: "Strength of Materials",
    courseCode: "CVE 201",
    status: "APPROVED",
  });
  assert.equal(approvedRes.delivered, true);

  const rejectedRes = await sendModerationStatusEmail({
    toEmail: "student@fuoye.edu.ng",
    userName: "Adaeze",
    resourceId: "sub_124",
    resourceTitle: "Blurry Scan",
    courseCode: "CVE 201",
    status: "REJECTED",
    rejectionReason: "Pages 3 to 5 are illegible.",
  });
  assert.equal(rejectedRes.delivered, true);

  assert.deepEqual(getModeratorAlertRecipients(), []);
  const noAlert = await sendNewSubmissionAlertEmail({
    resourceTitle: "Test",
    courseCode: "MEE 301",
    department: "Mechanical Engineering",
    medium: "PDF",
  });
  assert.equal(noAlert.delivered, false);
  assert.equal(noAlert.reason, "NO_RECIPIENTS");
});

test("Expanded FUOYE course registry covers all 5 departments and 100L–500L levels", async () => {
  const { COURSE_REGISTRY } = await import("@/lib/courses");
  const courses = Object.values(COURSE_REGISTRY);
  assert.ok(courses.length >= 60, `Expected >= 60 courses, got ${courses.length}`);

  for (const dept of DEPARTMENTS) {
    assert.ok(
      courses.some((c) => c.department === dept),
      `Expected courses for ${dept}`
    );
  }
  for (const lvl of ["100L", "200L", "300L", "400L", "500L"]) {
    assert.ok(
      courses.some((c) => c.level === lvl),
      `Expected courses for ${lvl}`
    );
  }
});

test("SEO robots and sitemap routes expose public catalog and protect private paths", async () => {
  const { default: robots } = await import("@/app/robots");
  const { default: sitemap } = await import("@/app/sitemap");
  const {
    buildCatalogMetadata,
    buildResourcePageMetadata,
    buildHomeJsonLd,
    buildResourceJsonLd,
  } = await import("@/lib/seo");

  const r = robots();
  const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
  const disallow = rules.flatMap((rule) =>
    Array.isArray(rule.disallow) ? rule.disallow : rule.disallow ? [rule.disallow] : []
  );
  assert.ok(disallow.includes("/api/"));
  assert.ok(disallow.includes("/moderation"));
  assert.ok(typeof r.sitemap === "string" && r.sitemap.endsWith("/sitemap.xml"));

  const entries = await sitemap();
  assert.ok(entries.length >= 7);
  assert.ok(entries.some((e) => e.url.endsWith("/resources")));
  assert.ok(entries.some((e) => e.url.includes("/resources?dept=civil")));

  // Catalog metadata produces department-specific canonical & title
  const civilMeta = buildCatalogMetadata({ dept: "civil" });
  assert.match(String(civilMeta.title), /Civil Engineering/i);
  assert.equal(civilMeta.alternates?.canonical, "/resources?dept=civil");

  // Search query permutations are marked noindex, follow
  const searchMeta = buildCatalogMetadata({ search: "thermodynamics" });
  assert.deepEqual(searchMeta.robots, { index: false, follow: true });

  // Non-existent resource metadata sets robots noindex and avoids duplicate title suffix
  const missingMeta = buildResourcePageMetadata(null);
  assert.deepEqual(missingMeta.robots, { index: false, follow: true });

  // Approved resource metadata avoids double brand suffix and sets canonical URL
  const approvedMeta = buildResourcePageMetadata({
    id: "sub_seo_1",
    title: "Fluid Mechanics Handout",
    courseCode: "MEE 303",
    department: "Mechanical Engineering",
    level: "300L",
    semester: "First Semester",
    type: "Lecture Note",
    medium: "PDF",
    status: "APPROVED",
  });
  assert.equal(approvedMeta.title, "MEE 303: Fluid Mechanics Handout");
  assert.equal(approvedMeta.alternates?.canonical, "/resources/sub_seo_1");

  const homeLd = buildHomeJsonLd("https://nuesalibrary.fuoye.edu.ng");
  assert.equal(homeLd["@graph"].length, 2);

  const resLd = buildResourceJsonLd(
    {
      id: "sub_seo_1",
      title: "Fluid Mechanics Handout",
      courseCode: "MEE 303",
      department: "Mechanical Engineering",
      level: "300L",
      semester: "First Semester",
      type: "Lecture Note",
      medium: "PDF",
    },
    "https://nuesalibrary.fuoye.edu.ng"
  );
  assert.equal(resLd["@graph"].length, 2);
});

test("AI Study Companion context selection bounds large PDFs, prioritizes current page, and flags scanned docs", async () => {
  const { selectRelevantDocumentContext } = await import("@/lib/ai-context");
  const { buildStudySystemPrompt, getConfiguredAiModel } = await import("@/lib/ai");

  // 1. Scanned / empty PDF detection
  const scanned = selectRelevantDocumentContext(
    [
      { page: 1, text: "   " },
      { page: 2, text: "12" },
    ],
    "Summarize this PDF",
    "summarize",
    1
  );
  assert.equal(scanned.isScannedOrEmpty, true);
  assert.equal(scanned.text, "");

  // 2. Small PDF passes through intact with page labels
  const small = selectRelevantDocumentContext(
    [
      { page: 1, text: "Thermodynamics first law: delta U equals Q minus W for closed systems." },
      { page: 2, text: "Second law of thermodynamics and Carnot efficiency eta = 1 - Tc/Th." },
    ],
    "Explain Carnot efficiency",
    "chat",
    1
  );
  assert.equal(small.isScannedOrEmpty, false);
  assert.equal(small.truncated, false);
  assert.deepEqual(small.includedPages, [1, 2]);
  assert.match(small.text, /\[Page 2\]/);

  // 3. Large textbook respects maxChars cap, prioritizes currentPage ± 2 & keyword match
  const bigPages = Array.from({ length: 40 }, (_, i) => ({
    page: i + 1,
    text:
      i + 1 === 27
        ? "Bernoulli equation derivation for inviscid steady incompressible flow along a streamline. ".repeat(15)
        : `General chapter ${i + 1} engineering notes and worked examples. `.repeat(25),
  }));
  const bounded = selectRelevantDocumentContext(
    bigPages,
    "Explain Bernoulli equation derivation",
    "chat",
    10,
    4000
  );
  assert.equal(bounded.truncated, true);
  assert.ok(bounded.text.length <= 4000);
  assert.ok(bounded.includedPages.includes(10), "Must include current reading page");
  assert.ok(bounded.includedPages.includes(27), "Must include keyword-matched page");

  // 4. Prompt builder includes security delimiters, citation format, and mode instructions
  const prompt = buildStudySystemPrompt({
    title: "Thermodynamics Complete Slides",
    courseCode: "MEE 301",
    department: "Mechanical Engineering",
    level: "300L",
    type: "Lecture Note",
    currentPage: 4,
    totalPages: 24,
    documentContext: small.text,
    mode: "quiz",
  });
  assert.match(prompt, /<document_context>/);
  assert.match(prompt, /\[Page N\]/);
  assert.match(prompt, /5-question multiple-choice practice quiz/i);
  assert.ok(getConfiguredAiModel().length > 0);
});

test("Moderation queue hydrates contributor identity while public resource projection strips it", async () => {
  const { getAllSubmissions } = await import("@/lib/db/submissions");
  const { toPublicResource } = await import("@/lib/db/types");

  const contributor = await createUser({
    name: "Kemi Contributor",
    email: `kemi_${Date.now()}@fuoye.edu.ng`,
    password: await hashPassword("StrongPass2026"),
    department: "Civil Engineering",
    level: "400L",
    avatar: "https://api.dicebear.com/7.x/lorelei/svg?seed=Kemi",
  });

  const sub = await createSubmission({
    id: `sub_contrib_${Date.now()}`,
    userId: contributor.id,
    title: "Geotechnical Lab Sheet",
    courseCode: "CVE 403",
    department: "Civil Engineering",
    level: "400L",
    semester: "First Semester",
    type: "Lecture Note",
    medium: "PDF",
    status: "PENDING_REVIEW",
  });

  const modQueue = await getAllSubmissions("PENDING_REVIEW", { limit: 100 });
  const match = modQueue.find((s) => s.id === sub.id);
  assert.ok(match);
  assert.equal(match.submittedBy?.name, "Kemi Contributor");
  assert.equal(match.submittedBy?.email, contributor.email);

  // Public catalog projection must never expose contributor PII
  const publicProj = toPublicResource(match) as unknown as Record<string, unknown>;
  assert.equal("submittedBy" in publicProj, false);
  assert.equal("userId" in publicProj, false);
});

test("In-browser document parser extracts structured content from DOCX, PPTX, XLSX, RTF, and TXT", async () => {
  const { parseDocumentBytes } = await import("@/lib/document-parser");

  // Helper to build a minimal valid store-mode (compressionMethod = 0) ZIP archive in memory
  function buildStoredZip(files: Array<{ name: string; content: string }>): Uint8Array {
    const encoder = new TextEncoder();
    const localChunks: Uint8Array[] = [];
    const cdChunks: Uint8Array[] = [];
    let offset = 0;

    for (const file of files) {
      const nameBytes = encoder.encode(file.name);
      const dataBytes = encoder.encode(file.content);

      const localHeader = new Uint8Array(30 + nameBytes.length + dataBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true); // Local file header signature
      lv.setUint16(4, 20, true); // Version needed
      lv.setUint16(8, 0, true); // Compression method: 0 (Stored)
      lv.setUint32(18, dataBytes.length, true); // Compressed size
      lv.setUint32(22, dataBytes.length, true); // Uncompressed size
      lv.setUint16(26, nameBytes.length, true); // File name length
      localHeader.set(nameBytes, 30);
      localHeader.set(dataBytes, 30 + nameBytes.length);
      localChunks.push(localHeader);

      const cdHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cdHeader.buffer);
      cv.setUint32(0, 0x02014b50, true); // Central directory signature
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(10, 0, true); // Stored
      cv.setUint32(20, dataBytes.length, true);
      cv.setUint32(24, dataBytes.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true); // Local header offset
      cdHeader.set(nameBytes, 46);
      cdChunks.push(cdHeader);

      offset += localHeader.length;
    }

    const cdSize = cdChunks.reduce((sum, c) => sum + c.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);

    const totalLen = offset + cdSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const c of localChunks) {
      out.set(c, pos);
      pos += c.length;
    }
    for (const c of cdChunks) {
      out.set(c, pos);
      pos += c.length;
    }
    out.set(eocd, pos);
    return out;
  }

  // 1. DOCX parsing
  const docxBytes = buildStoredZip([
    {
      name: "word/document.xml",
      content: `<?xml version="1.0" encoding="UTF-8"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
          <w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter 1: Thermodynamics</w:t></w:r></w:p>
            <w:p><w:r><w:t>First law of thermodynamics energy conservation.</w:t></w:r></w:p>
          </w:body>
        </w:document>`,
    },
  ]);
  const parsedDocx = await parseDocumentBytes(docxBytes, "lecture1.docx");
  assert.equal(parsedDocx.kind, "word");
  assert.equal(parsedDocx.pages.length, 1);
  assert.match(parsedDocx.pages[0].plainText, /Chapter 1: Thermodynamics/);
  assert.match(parsedDocx.pages[0].plainText, /First law of thermodynamics/);

  // 2. PPTX parsing
  const pptxBytes = buildStoredZip([
    {
      name: "ppt/slides/slide1.xml",
      content: `<?xml version="1.0" encoding="UTF-8"?>
        <p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
          <p:cSld><p:spTree>
            <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Fluid Mechanics Intro</a:t></a:r></a:p></p:txBody></p:sp>
            <p:sp><p:txBody><a:p><a:r><a:t>Bernoulli equation and applications</a:t></a:r></a:p></p:txBody></p:sp>
          </p:spTree></p:cSld>
        </p:sld>`,
    },
  ]);
  const parsedPptx = await parseDocumentBytes(pptxBytes, "slides.pptx");
  assert.equal(parsedPptx.kind, "presentation");
  assert.equal(parsedPptx.pages.length, 1);
  assert.equal(parsedPptx.pages[0].title, "Fluid Mechanics Intro");
  assert.match(parsedPptx.pages[0].plainText, /Bernoulli equation/);

  // 3. XLSX parsing
  const xlsxBytes = buildStoredZip([
    {
      name: "xl/sharedStrings.xml",
      content: `<sst><si><t>Student</t></si><si><t>Score</t></si></sst>`,
    },
    {
      name: "xl/workbook.xml",
      content: `<workbook><sheets><sheet name="Results" sheetId="1"/></sheets></workbook>`,
    },
    {
      name: "xl/worksheets/sheet1.xml",
      content: `<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row><row><c t="inlineStr"><is><t>Adaeze</t></is></c><c><v>95</v></c></row></sheetData></worksheet>`,
    },
  ]);
  const parsedXlsx = await parseDocumentBytes(xlsxBytes, "grades.xlsx");
  assert.equal(parsedXlsx.kind, "spreadsheet");
  assert.equal(parsedXlsx.pages[0].title, "Results");
  assert.match(parsedXlsx.pages[0].plainText, /Adaeze \| 95/);

  // 4. TXT & RTF parsing
  const txtBytes = new TextEncoder().encode("# Lecture Summary\n- Point A\n- Point B");
  const parsedTxt = await parseDocumentBytes(txtBytes, "notes.txt");
  assert.equal(parsedTxt.kind, "text");
  assert.match(parsedTxt.pages[0].plainText, /Lecture Summary/);

  const rtfBytes = new TextEncoder().encode("{\\rtf1\\ansi Engineering Mechanics\\par Statics and Dynamics}");
  const parsedRtf = await parseDocumentBytes(rtfBytes, "handout.rtf");
  assert.equal(parsedRtf.kind, "word");
  assert.match(parsedRtf.pages[0].plainText, /Engineering Mechanics/);
});





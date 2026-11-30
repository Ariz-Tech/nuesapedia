export const ACADEMIC_LEVELS = ["100L", "200L", "300L", "400L", "500L"] as const;
export type AcademicLevel = (typeof ACADEMIC_LEVELS)[number];

export const SEMESTERS = ["First Semester", "Second Semester"] as const;
export type SemesterName = (typeof SEMESTERS)[number];

export const ACADEMIC_SESSIONS = [
  "2026/2027",
  "2025/2026",
  "2024/2025",
  "2023/2024",
  "2022/2023",
  "2021/2022",
  "Older",
] as const;
export type AcademicSession = (typeof ACADEMIC_SESSIONS)[number];

export const USER_ROLES = ["STUDENT", "MODERATOR", "ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const SUBMISSION_MEDIUMS = ["PDF", "YOUTUBE"] as const;
export type SubmissionMedium = (typeof SUBMISSION_MEDIUMS)[number];

export const SUBMISSION_STATUSES = [
  "UPLOADING",
  "PENDING_REVIEW",
  "APPROVED",
  "REJECTED",
] as const;
export type SubmissionStatusType = (typeof SUBMISSION_STATUSES)[number];

export const MATERIAL_CATEGORIES = [
  "Lecture Note",
  "Past Question",
  "Video Tutorial",
] as const;
export type MaterialCategory = (typeof MATERIAL_CATEGORIES)[number];

/**
 * Canonical set of accepted material `type` values for uploads and edits.
 * Uploads normalize plural variants ("Lecture Notes"/"Past Questions") to their
 * singular canonical form before persisting, so stored values are always canonical.
 */
export const MATERIAL_TYPES = [
  "Lecture Note",
  "Lecture Notes",
  "Past Question",
  "Past Questions",
  "Tutorial / Problem Set",
  "Full Lecture Recording",
  "Concept / Topic Explainer",
  "Past Question Solution Walkthrough",
  "Software / CAD / Simulation Tutorial",
  "Video Tutorial",
] as const;
export type MaterialType = (typeof MATERIAL_TYPES)[number];

export const MEDIUMS = ["PDF", "YOUTUBE"] as const;
export type MediumName = (typeof MEDIUMS)[number];

export function isAcademicLevel(value: unknown): value is AcademicLevel {
  return (
    typeof value === "string" &&
    (ACADEMIC_LEVELS as readonly string[]).includes(value)
  );
}

export function isSemesterName(value: unknown): value is SemesterName {
  return (
    typeof value === "string" && (SEMESTERS as readonly string[]).includes(value)
  );
}

export function isMaterialType(value: unknown): value is MaterialType {
  return (
    typeof value === "string" &&
    (MATERIAL_TYPES as readonly string[]).includes(value)
  );
}

export function isMedium(value: unknown): value is MediumName {
  return typeof value === "string" && (MEDIUMS as readonly string[]).includes(value);
}

export const PDF_CATEGORIES = [
  "Lecture Note",
  "Past Question",
] as const;

export const VIDEO_CATEGORY = "Video Tutorial" as const;

export const CATALOG_FILTER_LEVELS = [
  "All Levels",
  ...ACADEMIC_LEVELS,
] as const;

export const CATALOG_FILTER_SEMESTERS = [
  "All Semesters",
  ...SEMESTERS,
] as const;

export const CATALOG_FILTER_CATEGORIES = [
  "All Categories",
  ...MATERIAL_CATEGORIES,
] as const;

export const PAGINATION = {
  DEFAULT_PAGE: 1,
  DEFAULT_PAGE_SIZE: 24,
  MAX_PAGE_SIZE: 100,
  MODERATION_PAGE_SIZE: 150,
} as const;

export const LIMITS = {
  TITLE_MIN_LENGTH: 3,
  TITLE_MAX_LENGTH: 200,
  COURSE_CODE_MIN_LENGTH: 3,
  COURSE_CODE_MAX_LENGTH: 20,
  DESCRIPTION_MAX_LENGTH: 1000,
  REJECTION_REASON_MIN_LENGTH: 5,
  REJECTION_REASON_MAX_LENGTH: 500,
  PASSWORD_MIN_LENGTH: 8,
  PASSWORD_MAX_LENGTH: 128,
} as const;



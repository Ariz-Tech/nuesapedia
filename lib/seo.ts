import type { Metadata } from "next";
import { DEPARTMENT_DETAILS, resolveDepartment } from "@/lib/departments";
import { resolveCourseMetadata } from "@/lib/courses";

const CATEGORIES = [
  "All Categories",
  "Lecture Note",
  "Past Question",
  "Video Tutorial",
] as const;

export function resolveBaseUrl(): string {
  const raw = process.env.APP_URL?.trim();
  if (raw && /^https?:\/\//i.test(raw)) {
    return raw.replace(/\/+$/, "");
  }
  return "https://nuesalibrary.fuoye.edu.ng";
}

export function normalizeCategoryParam(raw?: string): string {
  if (!raw) return "All Categories";
  const lower = raw.trim().toLowerCase();
  if (
    lower.includes("lecture") ||
    lower.includes("handout") ||
    lower.includes("note") ||
    lower.includes("slide")
  ) {
    return "Lecture Note";
  }
  if (lower.includes("past")) return "Past Question";
  if (lower.includes("video")) return "Video Tutorial";
  const exact = CATEGORIES.find((c) => c.toLowerCase() === lower);
  return exact || "All Categories";
}

export const normalizeCatalogCategoryParam = normalizeCategoryParam;

export function firstParam(
  val: string | string[] | undefined
): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

export function buildCatalogMetadata(
  sp: Record<string, string | string[] | undefined>
): Metadata {
  const rawDept = firstParam(sp.dept) || firstParam(sp.department);
  const rawCourse = firstParam(sp.course);
  const rawCategory = firstParam(sp.category);
  const rawMedium = firstParam(sp.medium);
  const rawSearch = firstParam(sp.search) ?? firstParam(sp.q);

  const deptInfo = rawDept ? resolveDepartment(rawDept) : undefined;
  const courseCode = rawCourse ? rawCourse.trim().toUpperCase() : undefined;
  const courseInfo = courseCode ? resolveCourseMetadata(courseCode) : undefined;
  const category = normalizeCategoryParam(rawCategory);

  let title = "Engineering Course Materials, Lecture Notes & Past Questions";
  let description =
    "Browse verified FUOYE engineering lecture notes, past questions, and video tutorials across Civil, Mechanical, Materials & Metallurgical, Agric & Bio-Resources, and Mining Engineering (100L–500L).";
  let canonical = "/resources";

  if (courseInfo && courseCode) {
    title = `${courseCode}: ${courseInfo.title} — Lecture Notes & Past Questions`;
    description = `Download verified lecture notes, past questions, and video tutorials for ${courseCode} (${courseInfo.title}) in the Department of ${courseInfo.department} (${courseInfo.level}, ${courseInfo.semester}) at FUOYE.`;
    canonical = `/resources?course=${encodeURIComponent(courseCode)}`;
  } else if (deptInfo) {
    title = `${deptInfo.name} (${deptInfo.code}) Course Materials & Past Questions`;
    description = `Explore verified ${deptInfo.name} (${deptInfo.code}) lecture notes, past questions, and video tutorials from 100L to 500L at Federal University Oye-Ekiti (FUOYE).`;
    canonical = `/resources?dept=${encodeURIComponent(deptInfo.slug)}`;
  } else if (category !== "All Categories") {
    title = `FUOYE Engineering ${category}s (100L–500L)`;
    description = `Access verified ${category.toLowerCase()}s across all five FUOYE Faculty of Engineering departments.`;
    canonical = `/resources?category=${encodeURIComponent(category)}`;
  } else if (rawMedium === "YOUTUBE") {
    title = "Engineering Video Tutorials & Recorded Lectures";
    description =
      "Watch curated engineering video tutorials and problem-solving walkthroughs aligned with the FUOYE Faculty of Engineering syllabus.";
    canonical = "/resources?medium=YOUTUBE";
  }

  const shouldNoIndex = Boolean(rawSearch?.trim()) || rawMedium === "OFFLINE";

  return {
    title,
    description,
    alternates: {
      canonical,
    },
    ...(shouldNoIndex
      ? {
          robots: {
            index: false,
            follow: true,
          },
        }
      : {}),
    openGraph: {
      title: `${title} | The NUESA Library`,
      description,
      url: canonical,
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} | The NUESA Library`,
      description,
    },
  };
}

export interface ResourceSeoInput {
  id: string;
  title: string;
  courseCode: string;
  department: string;
  level?: string;
  semester?: string;
  type: string;
  medium: "PDF" | "YOUTUBE";
  status?: string;
  description?: string;
  thumbnailUrl?: string;
  youtubeVideoId?: string;
  createdAt?: string;
}

export function buildResourceMetadata(
  resource: ResourceSeoInput | null
): Metadata {
  if (!resource || (resource.status && resource.status !== "APPROVED")) {
    return {
      title: "Course Material Not Found",
      description:
        "Digital faculty library for FUOYE Engineering course materials.",
      robots: {
        index: false,
        follow: true,
      },
    };
  }

  const courseMeta = resolveCourseMetadata(resource.courseCode, {
    department: resource.department,
    level: resource.level,
    semester: resource.semester,
  });
  const levelLabel = resource.level || courseMeta.level;
  const semesterLabel = resource.semester || courseMeta.semester;

  // Note: RootLayout applies `template: "%s | The NUESA Library"` automatically
  const title = `${resource.courseCode}: ${resource.title}`;
  const fullTitle = `${title} | The NUESA Library`;
  const description =
    resource.description ||
    `${resource.type} for ${resource.courseCode} (${courseMeta.title}), Department of ${resource.department} (${levelLabel}, ${semesterLabel}) at FUOYE.`;
  const canonicalPath = `/resources/${encodeURIComponent(resource.id)}`;

  const customOgImages =
    resource.medium === "YOUTUBE" && resource.thumbnailUrl
      ? [
          {
            url: resource.thumbnailUrl,
            width: 1200,
            height: 630,
            alt: resource.title,
          },
        ]
      : undefined;

  return {
    title,
    description,
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      title: fullTitle,
      description,
      url: canonicalPath,
      type: "article",
      ...(customOgImages ? { images: customOgImages } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      ...(resource.medium === "YOUTUBE" && resource.thumbnailUrl
        ? { images: [resource.thumbnailUrl] }
        : {}),
    },
  };
}

export const buildResourcePageMetadata = buildResourceMetadata;

export function buildHomeJsonLd(baseUrl = resolveBaseUrl()) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${baseUrl}/#website`,
        url: baseUrl,
        name: "The NUESA Library",
        alternateName: "NUESA FUOYE Digital Faculty Library",
        description:
          "Centralized digital engineering library for Federal University Oye-Ekiti (FUOYE) Faculty of Engineering students — verified lecture notes, past questions, video tutorials, and offline study vault.",
        inLanguage: "en-NG",
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: `${baseUrl}/resources?search={search_term_string}`,
          },
          "query-input": "required name=search_term_string",
        },
      },
      {
        "@type": "EducationalOrganization",
        "@id": `${baseUrl}/#organization`,
        name: "Nigerian Universities Engineering Students' Association (NUESA), FUOYE Chapter",
        alternateName: "The NUESA Library — FUOYE Faculty of Engineering",
        url: baseUrl,
        parentOrganization: {
          "@type": "CollegeOrUniversity",
          name: "Federal University Oye-Ekiti (FUOYE)",
          url: "https://fuoye.edu.ng",
        },
        department: DEPARTMENT_DETAILS.map((dept) => ({
          "@type": "Organization",
          name: `Department of ${dept.name}`,
          url: `${baseUrl}/resources?dept=${encodeURIComponent(dept.slug)}`,
        })),
      },
    ],
  };
}

export function buildResourceJsonLd(
  resource: ResourceSeoInput,
  baseUrl = resolveBaseUrl()
) {
  const courseMeta = resolveCourseMetadata(resource.courseCode, {
    department: resource.department,
    level: resource.level,
    semester: resource.semester,
  });
  const levelLabel = resource.level || courseMeta.level;
  const semesterLabel = resource.semester || courseMeta.semester;
  const deptInfo = resolveDepartment(resource.department);
  const resourceUrl = `${baseUrl}/resources/${encodeURIComponent(resource.id)}`;
  const isVideo = resource.medium === "YOUTUBE";

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Home",
            item: baseUrl,
          },
          {
            "@type": "ListItem",
            position: 2,
            name: "Resources",
            item: `${baseUrl}/resources`,
          },
          ...(deptInfo
            ? [
                {
                  "@type": "ListItem",
                  position: 3,
                  name: deptInfo.name,
                  item: `${baseUrl}/resources?dept=${encodeURIComponent(deptInfo.slug)}`,
                },
                {
                  "@type": "ListItem",
                  position: 4,
                  name: `${resource.courseCode}: ${resource.title}`,
                  item: resourceUrl,
                },
              ]
            : [
                {
                  "@type": "ListItem",
                  position: 3,
                  name: `${resource.courseCode}: ${resource.title}`,
                  item: resourceUrl,
                },
              ]),
        ],
      },
      {
        "@type": isVideo ? ["LearningResource", "VideoObject"] : "LearningResource",
        "@id": `${resourceUrl}#resource`,
        name: `${resource.courseCode}: ${resource.title}`,
        headline: resource.title,
        description:
          resource.description ||
          `${resource.type} for ${resource.courseCode} (${courseMeta.title}) in ${resource.department} (${levelLabel}, ${semesterLabel}) at FUOYE.`,
        url: resourceUrl,
        inLanguage: "en-NG",
        learningResourceType: resource.type,
        educationalLevel: levelLabel,
        isAccessibleForFree: true,
        ...(resource.createdAt
          ? {
              datePublished: resource.createdAt,
              uploadDate: resource.createdAt,
            }
          : {}),
        ...(isVideo && resource.thumbnailUrl
          ? { thumbnailUrl: [resource.thumbnailUrl] }
          : {}),
        ...(isVideo && resource.youtubeVideoId
          ? {
              embedUrl: `https://www.youtube.com/embed/${resource.youtubeVideoId}`,
            }
          : {}),
        about: {
          "@type": "Course",
          courseCode: resource.courseCode,
          name: courseMeta.title,
          description: courseMeta.description,
          provider: {
            "@type": "CollegeOrUniversity",
            name: "Federal University Oye-Ekiti (FUOYE)",
            url: "https://fuoye.edu.ng",
          },
        },
        provider: {
          "@type": "EducationalOrganization",
          name: "The NUESA Library — FUOYE Faculty of Engineering",
          url: baseUrl,
        },
      },
    ],
  };
}

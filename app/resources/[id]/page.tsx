import type { Metadata } from "next";
import { getResourceById } from "@/lib/db";
import { buildResourceJsonLd, buildResourceMetadata } from "@/lib/seo";
import type { CourseMaterialItem } from "@/lib/saved-client";
import ResourceReaderClient from "./ResourceReaderClient";

// ISR: cache public approved resource reader pages for 60s (invalidated via revalidateCatalog)
export const revalidate = 60;

interface PageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  let resource = null;
  try {
    resource = await getResourceById(id);
  } catch (err) {
    console.warn(`[generateMetadata] Could not fetch resource ${id} from database:`, err);
  }

  return buildResourceMetadata(resource);
}

export default async function ResourceReaderPage({ params }: PageProps) {
  const { id } = await params;
  let dbItem = null;
  try {
    dbItem = await getResourceById(id);
  } catch (err) {
    console.warn(`[ResourceReaderPage] Could not fetch resource ${id} from database:`, err);
  }

  let initialResource: CourseMaterialItem | null = null;
  if (dbItem && dbItem.status === "APPROVED") {
    initialResource = {
      id: dbItem.id,
      resourceId: dbItem.id,
      title: dbItem.title,
      courseCode: dbItem.courseCode,
      department: dbItem.department,
      level: dbItem.level,
      semester: dbItem.semester,
      sessionYear: dbItem.sessionYear,
      type: dbItem.type,
      medium: dbItem.medium,
      fileUrl: dbItem.fileUrl,
      fileName: dbItem.fileName,
      fileSize: dbItem.fileSize,
      downloads: dbItem.downloads,
      youtubeUrl: dbItem.youtubeUrl,
      youtubeVideoId: dbItem.youtubeVideoId,
      thumbnailUrl: dbItem.thumbnailUrl,
      description: dbItem.description,
      createdAt: dbItem.createdAt,
    };
  }

  const resourceJsonLd = initialResource
    ? buildResourceJsonLd(initialResource)
    : null;

  return (
    <>
      {resourceJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(resourceJsonLd).replace(/</g, "\\u003c"),
          }}
        />
      )}
      <ResourceReaderClient
        resourceId={id}
        initialResource={initialResource}
      />
    </>
  );
}

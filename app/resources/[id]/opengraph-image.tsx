import { ImageResponse } from "next/og";
import { getResourceById } from "@/lib/db";
import { resolveCourseMetadata } from "@/lib/courses";

export const alt = "Course Material — The NUESA Library";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default async function ResourceOpenGraphImage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  let resource = null;
  try {
    resource = await getResourceById(id);
  } catch {
    resource = null;
  }

  if (!resource || resource.status !== "APPROVED") {
    return new ImageResponse(
      (
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            padding: "72px",
            background: "linear-gradient(135deg, #0A251D 0%, #0C3B2E 100%)",
            color: "#FFFFFF",
            fontFamily: "sans-serif",
          }}
        >
          <div style={{ fontSize: 28, color: "#6EE7B7", fontWeight: 700 }}>
            THE NUESA LIBRARY • FUOYE ENGINEERING
          </div>
          <div
            style={{
              fontSize: 60,
              fontWeight: 800,
              marginTop: "20px",
              lineHeight: 1.15,
            }}
          >
            Engineering Course Material & Study Vault
          </div>
        </div>
      ),
      { ...size }
    );
  }

  const courseMeta = resolveCourseMetadata(resource.courseCode, {
    department: resource.department,
    level: resource.level,
    semester: resource.semester,
  });
  const levelLabel = resource.level ?? courseMeta.level ?? "";
  const semesterLabel = resource.semester ?? courseMeta.semester ?? "";
  const badgeMetaText = [levelLabel, semesterLabel].filter(Boolean).join(" • ");

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "60px 72px",
          background: "linear-gradient(135deg, #0A251D 0%, #0C3B2E 65%, #064E3B 100%)",
          color: "#FFFFFF",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            <div
              style={{
                display: "flex",
                padding: "10px 20px",
                borderRadius: "12px",
                background: "#10B981",
                color: "#052E16",
                fontSize: 26,
                fontWeight: 800,
              }}
            >
              {resource.courseCode}
            </div>
            <div
              style={{
                display: "flex",
                padding: "10px 20px",
                borderRadius: "9999px",
                background: "rgba(255, 255, 255, 0.12)",
                color: "#D1FAE5",
                fontSize: 22,
                fontWeight: 700,
              }}
            >
              {resource.type}
            </div>
          </div>

          {badgeMetaText && (
            <div
              style={{
                display: "flex",
                padding: "8px 18px",
                borderRadius: "10px",
                background: "rgba(255, 255, 255, 0.1)",
                color: "#E2E8F0",
                fontSize: 22,
                fontWeight: 600,
              }}
            >
              {badgeMetaText}
            </div>
          )}
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "16px",
            maxWidth: "1040px",
          }}
        >
          <div
            style={{
              fontSize: 26,
              color: "#6EE7B7",
              fontWeight: 700,
            }}
          >
            {courseMeta.title}
          </div>
          <div
            style={{
              fontSize: 56,
              fontWeight: 800,
              lineHeight: 1.12,
              color: "#FFFFFF",
            }}
          >
            {resource.title.length > 85
              ? `${resource.title.slice(0, 82)}...`
              : resource.title}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid rgba(255, 255, 255, 0.18)",
            paddingTop: "24px",
            fontSize: 22,
            color: "#A7F3D0",
            fontWeight: 600,
          }}
        >
          <div>{resource.department} • FUOYE</div>
          <div style={{ color: "#FFFFFF" }}>The NUESA Library</div>
        </div>
      </div>
    ),
    { ...size }
  );
}

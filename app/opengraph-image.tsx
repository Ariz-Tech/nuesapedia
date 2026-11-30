import { ImageResponse } from "next/og";

export const alt =
  "The NUESA Library — Digital Faculty Library for FUOYE Engineering";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          background: "linear-gradient(135deg, #0A251D 0%, #0C3B2E 60%, #064E3B 100%)",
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
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "14px",
              padding: "10px 22px",
              borderRadius: "9999px",
              background: "rgba(16, 185, 129, 0.18)",
              border: "1px solid rgba(16, 185, 129, 0.45)",
              color: "#A7F3D0",
              fontSize: 22,
              fontWeight: 700,
              letterSpacing: "0.06em",
            }}
          >
            NUESA FUOYE • DIGITAL FACULTY LIBRARY
          </div>

          <div
            style={{
              display: "flex",
              padding: "8px 18px",
              borderRadius: "12px",
              background: "rgba(255, 255, 255, 0.1)",
              color: "#E2E8F0",
              fontSize: 20,
              fontWeight: 600,
            }}
          >
            100L – 500L
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "20px",
            maxWidth: "980px",
          }}
        >
          <div
            style={{
              fontSize: 68,
              fontWeight: 800,
              lineHeight: 1.08,
              letterSpacing: "-0.02em",
              color: "#FFFFFF",
            }}
          >
            Everything You Need to Study Engineering.
          </div>
          <div
            style={{
              fontSize: 30,
              lineHeight: 1.4,
              color: "#D1FAE5",
              fontWeight: 500,
            }}
          >
            Verified lecture notes, past questions, video tutorials, and offline study vault for FUOYE Faculty of Engineering.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid rgba(255, 255, 255, 0.16)",
            paddingTop: "24px",
            fontSize: 22,
            color: "#A7F3D0",
            fontWeight: 600,
          }}
        >
          <div>CVE • MEE • MME • ABE • MNE</div>
          <div style={{ color: "#FFFFFF" }}>nuesalibrary.fuoye.edu.ng</div>
        </div>
      </div>
    ),
    {
      ...size,
    }
  );
}

import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import { SavedResourcesProvider } from "@/context/SavedResourcesContext";
import PwaRegistration from "@/components/PwaRegistration";

const geistSans = localFont({
  src: "./fonts/Geist-Latin.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
  display: "swap",
});

const geistMono = localFont({
  src: "./fonts/GeistMono-Latin.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  display: "swap",
  preload: false,
});

const plusJakarta = localFont({
  src: "./fonts/PlusJakartaSans-Latin.woff2",
  variable: "--font-jakarta",
  weight: "600 800",
  display: "swap",
});

export const viewport: Viewport = {
  themeColor: "#0C3B2E",
};

function resolveMetadataBase(): URL {
  const raw = process.env.APP_URL?.trim();
  if (raw && /^https?:\/\//i.test(raw)) {
    try {
      return new URL(raw);
    } catch {
      // Fall through to canonical default
    }
  }
  return new URL("https://nuesalibrary.fuoye.edu.ng");
}

export const metadata: Metadata = {
  metadataBase: resolveMetadataBase(),
  applicationName: "The NUESA Library",
  title: {
    default: "The NUESA Library — Digital Faculty Library | FUOYE Engineering",
    template: "%s | The NUESA Library",
  },
  description:
    "Everything you need to study engineering at Federal University Oye-Ekiti (FUOYE). Access verified lecture notes, past questions, video tutorials, and offline study documents across Civil, Mechanical, Materials & Metallurgical, Agric & Bio-Resources, and Mining Engineering.",
  keywords: [
    "FUOYE engineering past questions",
    "NUESA library FUOYE",
    "Federal University Oye-Ekiti engineering lecture notes",
    "FUOYE Civil Engineering course materials",
    "FUOYE Mechanical Engineering past questions",
    "FUOYE Materials and Metallurgical Engineering notes",
    "FUOYE Agric and Bio Resources Engineering",
    "FUOYE Mining Engineering handouts",
    "Nigerian engineering lecture notes PDF",
  ],
  authors: [{ name: "NUESA FUOYE Faculty of Engineering" }],
  creator: "NUESA FUOYE",
  publisher: "Faculty of Engineering, Federal University Oye-Ekiti",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "en_NG",
    url: "/",
    siteName: "The NUESA Library",
    title: "The NUESA Library — Digital Faculty Library | FUOYE Engineering",
    description:
      "Centralized digital engineering library for FUOYE Faculty of Engineering students — verified lecture notes, past questions, video tutorials, and offline study vault.",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "The NUESA Library",
      },
      { url: "/icons/icon.svg", alt: "The NUESA Library" },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "The NUESA Library — Digital Faculty Library | FUOYE Engineering",
    description:
      "Access verified lecture notes, past questions, and video tutorials for FUOYE Faculty of Engineering.",
    images: ["/opengraph-image", "/icons/icon.svg"],
  },
  icons: {
    icon: "/icons/icon.svg",
    apple: "/icons/icon.svg",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "The NUESA Library",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${plusJakarta.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#FAFAFA] text-slate-900 selection:bg-emerald-100 selection:text-emerald-900">
        <AuthProvider>
          <SavedResourcesProvider>
            <PwaRegistration />
            {children}
          </SavedResourcesProvider>
        </AuthProvider>
      </body>
    </html>
  );
}

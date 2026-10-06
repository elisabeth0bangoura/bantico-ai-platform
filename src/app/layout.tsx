import "./globals.css";

import type { Metadata } from "next";
import type { ReactNode } from "react";

import localFont from "next/font/local";
import { Geist } from "next/font/google";

import { cn } from "@/lib/utils";
import MixpanelAnalytics from "@/components/analytics/MixpanelAnalytics";

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-sans",
});

const inter = localFont({
  src: [
    {
      path: "../Inter-VariableFont_opsz,wght.ttf",
      weight: "100 900",
      style: "normal",
    },
    {
      path: "../Inter-Italic-VariableFont_opsz,wght.ttf",
      weight: "100 900",
      style: "italic",
    },
  ],
  display: "swap",
  variable: "--font-inter",
});

const literata = localFont({
  src: [
    {
      path: "../Literata-VariableFont_opsz,wght.ttf",
      weight: "200 700",
      style: "normal",
    },
    {
      path: "../Literata-Italic-VariableFont_opsz,wght.ttf",
      weight: "200 700",
      style: "italic",
    },
  ],
  display: "swap",
  variable: "--font-literata",
});

const siteUrl = "https://app.bantico.com";

const title =
  "Bantico — Customer acquisition infrastructure";

const description =
  "Bantico runs outbound for companies end to end. Tell us what you sell, who you want to reach, and your goal. Bantico handles prospect research, outreach, follow-up, qualification, and handoff.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),

  title: {
    default: title,
    template: "%s | Bantico",
  },

  description,

  applicationName: "Bantico",

  authors: [
    {
      name: "Bantico Ltd",
    },
  ],

  creator: "Bantico Ltd",
  publisher: "Bantico Ltd",

  openGraph: {
    title,
    description,
    url: siteUrl,
    siteName: "Bantico",
    type: "website",

    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Bantico — Customer acquisition infrastructure",
      },
    ],
  },

  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: ["/og-image.png"],
  },

  /*
   * The Bantico application is private product UI.
   * Public positioning and structured data live on bantico.com.
   */
  robots: {
    index: false,
    follow: false,
    nocache: true,

    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
      "max-image-preview": "none",
      "max-snippet": 0,
      "max-video-preview": 0,
    },
  },

  icons: {
    icon: "/favicon.ico?v=305",
    shortcut: "/favicon.ico?v=305",
    apple: "/apple-icon.png?v=305",
  },
};

export default function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      style={{
        backgroundColor: "#EFEFEB",
      }}
      className={cn(
        "font-sans",
        geist.variable,
      )}
    >
      <head>
        <script
          src="https://cdn.visitors.now/v.js"
          data-token="3775883f-b888-42d0-aaf0-cdb6c8be2663"
          data-persist
        />
      </head>

      <body
        className={`${inter.className} ${inter.variable} ${literata.variable}`}
        suppressHydrationWarning
      >
        <MixpanelAnalytics />

        {children}
      </body>
    </html>
  );
}
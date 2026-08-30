import "./globals.css";

import type { Metadata } from "next";
import type { ReactNode } from "react";

import localFont from "next/font/local";
import { Geist } from "next/font/google";
import Script from "next/script";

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

const banticoToken =
  process.env.NEXT_PUBLIC_BANTICO_TOKEN;

const siteDescription =
  "Bantico helps founders and teams find people on Reddit already talking about problems their product solves, turn conversations into relationships, and follow up until they become customers.";

const structuredData = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",

  name: "Bantico",

  applicationCategory:
    "BusinessApplication",

  applicationSubCategory:
    "Reddit CRM and customer acquisition software",

  operatingSystem:
    "Web",

  url:
    "https://app.bantico.com",

  description:
    siteDescription,

  offers: {
    "@type": "Offer",
    price: "39",
    priceCurrency: "USD",
  },

  featureList: [
    "Find high-intent Reddit conversations",
    "Discover potential customers on Reddit",
    "Track Reddit opportunities",
    "Save Reddit users as relationships",
    "Preserve conversation context",
    "Track replies and interactions",
    "Monitor relevant Reddit activity",
    "Relationship watchlists",
    "Saved Reddit searches",
    "AI conversation summaries",
    "AI opportunity relevance analysis",
    "Tasks and follow-ups",
    "Custom relationship lists",
    "Shared team workspaces",
  ],

  audience: {
    "@type": "BusinessAudience",

    audienceType:
      "Founders, startups, marketers, agencies, consultants, sales teams, and customer-facing teams",
  },
};

export const metadata: Metadata = {
  metadataBase: new URL(
    "https://app.bantico.com",
  ),

  title: {
    default:
      "Bantico App — Reddit CRM for Customer Acquisition",

    template:
      "%s | Bantico",
  },

  description:
    siteDescription,

  keywords: [
    "Bantico",
    "Bantico app",

    "Reddit CRM",
    "Reddit customer acquisition",
    "find customers on Reddit",
    "Reddit lead generation",
    "Reddit leads",
    "Reddit prospecting",
    "Reddit outreach",
    "Reddit sales",
    "Reddit marketing",

    "Reddit monitoring",
    "Reddit conversation monitoring",
    "Reddit social listening",
    "Reddit opportunity tracking",
    "Reddit relationship management",

    "find Reddit conversations",
    "find potential customers on Reddit",
    "high intent Reddit conversations",
    "Reddit buying intent",

    "startup customer acquisition",
    "founder led sales",
    "early stage customer acquisition",

    "relationship CRM",
    "social CRM",
    "customer relationship software",

    "Reddit follow up",
    "Reddit relationship tracking",
    "Reddit watchlists",
  ],

  applicationName:
    "Bantico",

  authors: [
    {
      name: "Bantico",
    },
  ],

  creator:
    "Bantico",

  publisher:
    "Bantico",

  alternates: {
    canonical:
      "https://app.bantico.com",
  },

  openGraph: {
    title:
      "Bantico — Turn Reddit Conversations Into Customers",

    description:
      siteDescription,

    url:
      "https://app.bantico.com",

    siteName:
      "Bantico",

    type:
      "website",

    images: [
      {
        url:
          "/og-image.png",

        width:
          1200,

        height:
          630,

        alt:
          "Bantico — turn Reddit conversations into customers",
      },
    ],
  },

  twitter: {
    card:
      "summary_large_image",

    title:
      "Bantico — Turn Reddit Conversations Into Customers",

    description:
      siteDescription,

    images: [
      "/og-image.png",
    ],
  },

  robots: {
    index:
      false,

    follow:
      false,

    googleBot: {
      index:
        false,

      follow:
        false,

      "max-image-preview":
        "large",

      "max-snippet":
        -1,

      "max-video-preview":
        -1,
    },
  },

  icons: {
    icon:
      "/favicon.ico?v=305",

    shortcut:
      "/favicon.ico?v=305",

    apple:
      "/apple-icon.png?v=305",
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
        backgroundColor:
          "#EFEFEB",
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
        ></script>

        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html:
              JSON.stringify(
                structuredData,
              ).replace(
                /</g,
                "\\u003c",
              ),
          }}
        />
      </head>

      <body
        className={`${inter.className} ${inter.variable} ${literata.variable}`}
        suppressHydrationWarning
      >
        <MixpanelAnalytics />

        {children}

        <Script
          id="bantico-app-structured-data"
          type="application/ld+json"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html:
              JSON.stringify(
                structuredData,
              ).replace(
                /</g,
                "\\u003c",
              ),
          }}
        />
      </body>
    </html>
  );
}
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

const banticoToken = process.env.NEXT_PUBLIC_BANTICO_TOKEN;

const siteUrl = "https://app.bantico.com";

const siteDescription =
  "Bantico finds people on Reddit already showing buying intent, reaches out automatically, and runs customizable sales flows that follow up, react to replies, and move interested prospects toward becoming customers.";

const structuredData = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",

  name: "Bantico",

  applicationCategory: "BusinessApplication",

  applicationSubCategory:
    "Automated customer acquisition and Reddit sales automation platform",

  operatingSystem: "Web",

  url: siteUrl,

  description: siteDescription,

  offers: {
    "@type": "Offer",
    price: "29",
    priceCurrency: "USD",
  },

  featureList: [
    "Find customers already showing buying intent on Reddit",
    "Discover people talking about problems your product solves",
    "Find people searching for alternatives",
    "Find people asking for recommendations",
    "Identify high-intent Reddit conversations",
    "Identify prospects behind relevant Reddit posts and comments",
    "Qualify prospects based on buying intent",
    "Automatically reach out to qualified prospects",
    "Generate personalized Reddit outreach",
    "Send first messages automatically",
    "Create customizable sales flows",
    "Add automated follow-up messages",
    "Wait before continuing outreach",
    "Branch flows based on prospect behavior",
    "Use if/else logic in sales flows",
    "Stop automation when a prospect replies",
    "Move active conversations into the inbox",
    "Track outreach and replies",
    "Identify interested prospects",
    "Move prospects through automated sales flows",
    "Bring qualified conversations closer to a sale",
  ],

  audience: {
    "@type": "BusinessAudience",

    audienceType:
      "Founders, startups, agencies, consultants, marketers, and sales teams",
  },
};

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),

  title: {
    default: "Bantico App — Find Customers & Automate Reddit Outreach",
    template: "%s | Bantico",
  },

  description: siteDescription,

  keywords: [
    "Bantico",
    "Bantico app",
    "find customers on Reddit",
    "Reddit customer acquisition",
    "Reddit sales automation",
    "Reddit outreach automation",
    "Reddit lead generation",
    "Reddit prospecting",
    "Reddit buying intent",
    "Reddit customer intent",
    "find buyers on Reddit",
    "find Reddit leads",
    "Reddit DM automation",
    "Reddit follow up automation",
    "Reddit sales flows",
    "Reddit sales funnel",
    "automated customer acquisition",
    "customer acquisition automation",
    "AI sales outreach",
    "AI sales automation",
    "AI follow up",
    "buyer intent software",
    "intent based outreach",
    "sales workflow automation",
    "sales funnel automation",
    "find people looking for alternatives",
    "find people asking for recommendations",
    "find people who need your product",
    "startup customer acquisition",
    "founder led sales",
  ],

  applicationName: "Bantico",

  authors: [
    {
      name: "Bantico",
    },
  ],

  creator: "Bantico",
  publisher: "Bantico",

  alternates: {
    canonical: siteUrl,
  },

  openGraph: {
    title: "Bantico — Find Buyers, Reach Out, and Move Them Toward a Sale",
    description: siteDescription,
    url: siteUrl,
    siteName: "Bantico",
    type: "website",

    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Bantico — automated customer acquisition and Reddit outreach",
      },
    ],
  },

  twitter: {
    card: "summary_large_image",
    title: "Bantico — Find Buyers, Reach Out, and Move Them Toward a Sale",
    description: siteDescription,
    images: ["/og-image.png"],
  },

  robots: {
    index: false,
    follow: false,

    googleBot: {
      index: false,
      follow: false,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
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
      className={cn("font-sans", geist.variable)}
    >
      <head>
        <script
          src="https://cdn.visitors.now/v.js"
          data-token="3775883f-b888-42d0-aaf0-cdb6c8be2663"
          data-persist
        />

        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(structuredData).replace(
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
            __html: JSON.stringify(structuredData).replace(
              /</g,
              "\\u003c",
            ),
          }}
        />
      </body>
    </html>
  );
}
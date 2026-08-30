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
  "Bantico tells outbound teams when someone from their Clay, Apollo, or CRM list is on their website right now, what they viewed, and when to follow up.";

const structuredData = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",

  name: "Bantico App",

  applicationCategory:
    "BusinessApplication",

  operatingSystem: "Web",

  url: "https://app.bantico.com",

  description: siteDescription,

  offers: {
    "@type": "Offer",
    price: "49",
    priceCurrency: "USD",
  },
};

export const metadata: Metadata = {
  metadataBase: new URL(
    "https://app.bantico.com",
  ),

  title: {
    default:
      "Bantico App | Know Which Leads Are Warm Right Now",

    template:
      "%s | Bantico",
  },

  description:
    siteDescription,

  keywords: [
    "Bantico app",
    "known lead intent",
    "warm lead alerts",
    "warm lead tracking",
    "real-time lead intent",
    "website intent alerts",
    "known lead website tracking",
    "live website visitor alerts",
    "lead visit notifications",
    "lead engagement tracking",
    "lead list website tracking",
    "Clay lead tracking",
    "Clay website intent",
    "Clay outbound tracking",
    "Apollo lead tracking",
    "Apollo website intent",
    "CRM lead intent",
    "CRM website tracking",
    "CSV lead tracking",
    "outbound lead intent",
    "outbound engagement alerts",
    "outbound sales signals",
    "outbound follow-up alerts",
    "cold email tracking",
    "cold outreach tracking",
    "LinkedIn outreach tracking",
    "pricing page alerts",
    "sales intent alerts",
    "sales signal platform",
    "sales follow-up software",
    "follow-up timing",
    "Slack lead alerts",
    "email lead alerts",
    "B2B lead tracking",
    "campaign tracking",
    "tracked lead links",
    "AI follow-up drafts",
    "outreach attribution",
    "Instantly follow-up tracking",
    "Smartlead follow-up tracking",
    "HubSpot lead intent",
    "Salesforce lead intent",
    "B2B cold email agencies",
    "agency client reporting",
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
      "Bantico App | Know Which Leads Are Warm Right Now",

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
          "Bantico — know when someone from your Clay, Apollo, or CRM list is warm right now",
      },
    ],
  },

  twitter: {
    card:
      "summary_large_image",

    title:
      "Bantico App | Know Which Leads Are Warm Right Now",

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
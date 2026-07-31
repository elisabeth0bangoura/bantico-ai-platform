import localFont from "next/font/local";

export const inter = localFont({
  src: [
    {
      path: "./fonts/Inter/Inter-VariableFont_opsz,wght.ttf",
      weight: "100 900",
      style: "normal",
    },
    {
      path: "./fonts/Inter/Inter-Italic-VariableFont_opsz,wght.ttf",
      weight: "100 900",
      style: "italic",
    },
  ],
  display: "swap",
  variable: "--font-inter",
});

export const literata = localFont({
  src: [
    {
      path: "./fonts/Literata/Literata-VariableFont_opsz,wght.ttf",
      weight: "200 700",
      style: "normal",
    },
    {
      path: "./fonts/Literata/Literata-Italic-VariableFont_opsz,wght.ttf",
      weight: "200 700",
      style: "italic",
    },
  ],
  display: "swap",
  variable: "--font-literata",
});

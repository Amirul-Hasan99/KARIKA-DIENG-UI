import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "@flaticon/flaticon-uicons/css/regular/rounded.css";
import "@flaticon/flaticon-uicons/css/solid/rounded.css";
import "@flaticon/flaticon-uicons/css/brands/all.css";
import "./globals.css";

const plusJakarta = localFont({
  src: "./fonts/plus-jakarta-sans-latin.woff2",
  weight: "500 800",
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-latin.woff2",
  weight: "500 700",
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://di-oleh-oleh.vercel.app"),
  title: "D'Oleh-Oleh Dieng — Oleh-Oleh Wonosobo & Manisan Carica Asli",
  description: "Pesan oleh-oleh khas Dieng dan Wonosobo: Carica, Mie Ongklok, Keripik Tempe Kemul, dan Opak Singkong. Pengantaran hingga radius 8 km dari Titik 0 Dieng.",
  openGraph: {
    type: "website",
    locale: "id_ID",
    url: "https://di-oleh-oleh.vercel.app",
    siteName: "D'Oleh-Oleh Dieng",
    title: "D'Oleh-Oleh Dieng — Oleh-Oleh Wonosobo & Manisan Carica Asli",
    description: "Pesan oleh-oleh khas Dieng dan Wonosobo, diantar hingga radius 8 km dari Titik 0 Dieng.",
    images: [
      {
        url: "/icon-d-oleh2.png",
        width: 512,
        height: 512,
        alt: "Logo D'Oleh-Oleh Dieng dengan latar hijau",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "D'Oleh-Oleh Dieng — Oleh-Oleh Wonosobo",
    description: "Pesan oleh-oleh khas Dieng dan Wonosobo.",
    images: ["/icon-d-oleh2.png"],
  },
  icons: {
    icon: [
      { url: "/icon-d-oleh2.png", type: "image/png", sizes: "256x256" },
      { url: "/images/logo-d-oleh2.webp", type: "image/webp" },
    ],
    apple: [{ url: "/icon-d-oleh2.png", sizes: "256x256", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#164B35",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id">
      <body className={`${plusJakarta.variable} ${jetbrainsMono.variable} font-sans min-h-screen bg-[#F7F5F0] text-[#1C1917] antialiased selection:bg-[#D97706] selection:text-white`}>
        {children}
      </body>
    </html>
  );
}

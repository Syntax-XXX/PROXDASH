import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";
import { ThemeProvider } from "@/components/layout/theme-provider";
import { ToastProvider } from "@/components/ui/toast";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: {
    default: "Infrastructure Dashboard",
    template: "%s · Infrastructure Dashboard",
  },
  description:
    "Modular monitoring platform for nodes, virtual machines, containers, and storage.",
  applicationName: "Infrastructure Dashboard",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b0c10" },
    { media: "(prefers-color-scheme: light)", color: "#f7f8fa" },
  ],
  width: "device-width",
  initialScale: 1,
};

/**
 * Theme is applied before first paint to avoid a flash of the wrong palette.
 * Dark is the default; a stored preference wins.
 */
const THEME_INIT = `(function(){try{var t=localStorage.getItem('infra-theme');var m=localStorage.getItem('infra-density');var r=document.documentElement;r.classList.remove('dark','light');r.classList.add(t==='light'?'light':'dark');if(m)r.dataset.density=m;}catch(e){document.documentElement.classList.add('dark');}})();`;

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} dark`}
      suppressHydrationWarning
    >
      <head>
        {/* The browser hides the nonce from scripts, so React would report a mismatch. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_INIT }}
        />
      </head>
      <body className="min-h-dvh bg-canvas text-text antialiased">
        <ThemeProvider>
          <ToastProvider>{children}</ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}

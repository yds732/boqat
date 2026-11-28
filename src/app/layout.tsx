import type { Metadata } from "next";
import "./globals.css";

// No web fonts from Google: the demo must run with no internet.
// Put any font files in public/fonts and load them from globals.css.

export const metadata: Metadata = {
  title: "The Stall",
  description: "A stalling machine for students that turns into a three-second rule for supervisors.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}

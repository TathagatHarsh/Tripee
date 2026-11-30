"use client";
import "./globals.css";

/** Replaces the root layout when it fails, so it brings its own <html> and <body>. */
export default function GlobalError({ reset }: { error: Error; reset(): void }) {
  return (
    <html lang="en-IN">
      <body style={{ margin: 0, minHeight: "100vh", background: "#FAF7EF", color: "#3b2a20", fontFamily: "system-ui, sans-serif" }}>
        <main role="alert" style={{ maxWidth: 560, margin: "0 auto", padding: "64px 16px" }}>
          <p style={{ fontSize: 12, letterSpacing: "0.15em", textTransform: "uppercase", fontWeight: 600 }}>MakeYourCakes</p>
          <h1 style={{ fontSize: 30, margin: "12px 0" }}>We couldn’t load this page.</h1>
          <p style={{ lineHeight: 1.6 }}>Please try again in a moment.</p>
          <div style={{ display: "flex", gap: 12, marginTop: 20 }}>
            <button type="button" onClick={reset} style={{ padding: "10px 18px", borderRadius: 999, border: 0, background: "#3b2a20", color: "#FAF7EF", cursor: "pointer" }}>
              Try again
            </button>
            {/* A plain <a>: the router may be what broke. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" style={{ padding: "10px 18px", color: "inherit" }}>Home</a>
          </div>
        </main>
      </body>
    </html>
  );
}

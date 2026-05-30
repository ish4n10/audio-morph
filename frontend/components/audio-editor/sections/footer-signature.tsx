const iconClassName = "h-4 w-4";

function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={iconClassName} aria-hidden="true">
      <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.21.68-.48 0-.24-.01-1.03-.01-1.86-2.5.46-3.15-.61-3.35-1.17-.11-.28-.59-1.16-1-1.4-.34-.18-.82-.64-.01-.65.76-.01 1.3.7 1.48.98.87 1.47 2.27 1.05 2.83.8.09-.63.34-1.05.62-1.29-2.22-.25-4.55-1.11-4.55-4.93 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.56 9.56 0 0 1 5 0c1.91-1.3 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.58 1.03 2.68 0 3.83-2.34 4.68-4.57 4.93.36.31.67.91.67 1.84 0 1.33-.01 2.39-.01 2.72 0 .27.18.58.69.48A10 10 0 0 0 12 2Z" />
    </svg>
  );
}

function LinkedInIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={iconClassName} aria-hidden="true">
      <path d="M6.94 8.5H3.56V20h3.38V8.5ZM5.25 3a1.97 1.97 0 1 0 0 3.94 1.97 1.97 0 0 0 0-3.94ZM20.44 12.42c0-3.45-1.84-5.05-4.29-5.05-1.98 0-2.87 1.09-3.37 1.86V8.5H9.4c.04.48 0 11.5 0 11.5h3.38v-6.42c0-.34.02-.68.12-.92.27-.68.89-1.39 1.94-1.39 1.37 0 1.92 1.05 1.92 2.58V20h3.38v-7.58Z" />
    </svg>
  );
}

export function FooterSignature() {
  return (
    <footer className="mt-6 flex flex-col gap-4 rounded-[22px] border border-sand/80 bg-[linear-gradient(180deg,rgba(255,252,247,0.96),rgba(248,242,233,0.94))] px-5 py-4 text-sm text-warm-gray shadow-[0_18px_50px_rgba(31,28,23,0.05)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
      <p className="text-sm leading-relaxed text-main-text/86">
        Made with ❤️ by{" "}
        <span className="font-semibold tracking-[0.04em] text-accent">Ishan</span>
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <a
          href="https://github.com/ish4n10"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 rounded-full border border-sand/90 bg-soft-mint/55 px-3 py-2 font-medium text-accent transition duration-200 hover:-translate-y-0.5 hover:border-accent/35 hover:bg-soft-mint/85 hover:text-accent-dark"
        >
          <GitHubIcon />
          <span>GitHub</span>
        </a>

        <a
          href="https://linkedin.com/in/ish4n10"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 rounded-full border border-sand/90 bg-soft-mint/55 px-3 py-2 font-medium text-accent transition duration-200 hover:-translate-y-0.5 hover:border-accent/35 hover:bg-soft-mint/85 hover:text-accent-dark"
        >
          <LinkedInIcon />
          <span>LinkedIn</span>
        </a>
      </div>
    </footer>
  );
}

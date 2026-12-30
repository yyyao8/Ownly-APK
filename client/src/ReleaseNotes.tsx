export function ReleaseNotes({ body }: { body: unknown }) {
  const text = typeof body === "string" ? body.trim() : "";
  if (!text) return null;
  return (
    <section aria-label="本次更新" className="mt-3 text-sm text-[var(--text)]">
      <h3 className="font-semibold">本次更新</h3>
      <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[var(--dim)] [overflow-wrap:anywhere]">{text}</p>
    </section>
  );
}

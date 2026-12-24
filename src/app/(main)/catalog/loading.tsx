export default function CatalogLoading() {
  return (
    <section className="page-section py-20 sm:py-24" aria-busy="true">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Catalog</h1>
      <p className="mt-4 text-[var(--muted)]" role="status">
        Loading products…
      </p>
    </section>
  );
}

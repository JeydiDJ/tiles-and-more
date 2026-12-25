export default function MainLoading() {
  return (
    <section role="status" aria-label="Loading page" className="page-section animate-pulse py-20 sm:py-24">
      <div className="h-3 w-28 rounded bg-[#ece8e5]" />
      <div className="mt-5 h-10 w-72 max-w-full rounded bg-[#e9e5e1]" />
      <div className="mt-5 h-4 w-96 max-w-full rounded bg-[#f0edeb]" />
      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((item) => <div key={item} className="aspect-[4/3] rounded-xl bg-[#f0edeb]" />)}
      </div>
      <span className="sr-only">Loading page</span>
    </section>
  );
}

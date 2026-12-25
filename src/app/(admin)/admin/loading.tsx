export default function AdminLoading() {
  return (
    <div role="status" aria-label="Loading admin page" className="grid gap-6 animate-pulse">
      <section className="rounded-[1.75rem] border border-[#e3e7f0] bg-white p-6 shadow-[0_14px_30px_rgba(35,31,32,0.04)]">
        <div className="h-3 w-28 rounded bg-[#eceef3]" />
        <div className="mt-4 h-8 w-60 max-w-full rounded bg-[#e7e9f0]" />
        <div className="mt-4 h-4 w-96 max-w-full rounded bg-[#f0f1f5]" />
      </section>
      <section className="rounded-[1.5rem] border border-[#e3e7f0] bg-white p-6 shadow-[0_14px_30px_rgba(35,31,32,0.04)]">
        <div className="h-5 w-40 rounded bg-[#e7e9f0]" />
        <div className="mt-5 grid gap-3">
          {[0, 1, 2].map((row) => <div key={row} className="h-14 rounded-xl bg-[#f0f1f5]" />)}
        </div>
      </section>
      <span className="sr-only">Loading admin page</span>
    </div>
  );
}

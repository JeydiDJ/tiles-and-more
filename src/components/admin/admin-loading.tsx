export default function AdminLoading() {
  return (
    <div
      role="status"
      aria-label="Loading page"
      className="grid gap-6 motion-safe:animate-pulse"
    >
      <div className="grid gap-4 rounded-3xl border border-[#e7e9f2] bg-white p-6">
        <div className="h-3 w-24 rounded-full bg-[#9899aa]/20" />
        <div className="h-8 w-3/5 max-w-sm rounded-lg bg-[#9899aa]/25" />
        <div className="h-4 w-4/5 max-w-lg rounded-full bg-[#9899aa]/15" />
      </div>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-28 rounded-3xl border border-[#e7e9f2] bg-white"
          />
        ))}
      </div>
      <div className="grid gap-7 rounded-3xl border border-[#e7e9f2] bg-white p-6">
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-4 rounded-lg bg-[#9899aa]/15" />
        ))}
      </div>
    </div>
  );
}

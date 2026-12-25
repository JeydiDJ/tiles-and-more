import { cn } from "@/lib/utils";
import { logoutAction } from "@/app/(admin)/admin/actions";

type AdminSessionBarProps = {
  email?: string;
  compact?: boolean;
};

export function AdminSessionBar({ email, compact = false }: AdminSessionBarProps) {
  return (
    <div className={cn("text-sm text-[#6f6a75]", compact && "text-center")}>
      <p
        title={email}
        className={cn("truncate font-medium text-[#17141a]", compact && "text-xs uppercase tracking-[0.14em]")}
      >
        {compact ? "User" : (email ?? "Signed in")}
      </p>
      <form action={logoutAction} className="mt-1">
        <button
          type="submit"
          aria-label="Sign out"
          className={cn(
            "inline-flex cursor-pointer items-center justify-center text-xs font-medium uppercase tracking-[0.14em] text-[#17141a] transition hover:text-[var(--brand)]",
            compact
              ? "rounded-full border border-[#e7e9f2] px-3 py-2 hover:border-[#cfd5e2]"
              : "border-b border-[#17141a]/25 px-0 py-2 hover:border-[var(--brand)]",
          )}
        >
          {compact ? "Out" : "Sign Out"}
        </button>
      </form>
    </div>
  );
}

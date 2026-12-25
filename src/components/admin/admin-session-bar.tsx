import { cn } from "@/lib/utils";
import { logoutAction } from "@/app/(admin)/admin/actions";

type AdminSessionBarProps = {
  email?: string;
  compact?: boolean;
};

export function AdminSessionBar({ email, compact = false }: AdminSessionBarProps) {
  return (
    <div className={cn("text-sm text-[#dedee3]", compact && "text-center")}>
      <p
        title={email}
        className={cn("truncate font-medium text-white", compact && "text-xs uppercase tracking-[0.14em]")}
      >
        {compact ? "User" : (email ?? "Signed in")}
      </p>
      <form action={logoutAction} className="mt-1">
        <button
          type="submit"
          aria-label="Sign out"
          className={cn(
            "inline-flex cursor-pointer items-center justify-center text-xs font-medium uppercase tracking-[0.14em] text-white transition hover:text-[#ff999c]",
            compact
              ? "rounded-full border border-[#66686e] px-3 py-2 hover:border-[#cfd5e2]"
              : "border-b border-[#67686f] px-0 py-2 hover:border-[#ff999c]",
          )}
        >
          {compact ? "Out" : "Sign Out"}
        </button>
      </form>
    </div>
  );
}

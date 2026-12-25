"use client";
import { useEffect, useRef } from "react";
import { mountSales } from "./sales";
import { useSearchParams } from "next/navigation";

export function SalesWorkspace({ accountingUrl }: { accountingUrl: string }) {
  const host = useRef<HTMLDivElement>(null);
  const params = useSearchParams();
  useEffect(() => {
    const node = host.current!;
    const root = node.shadowRoot ?? node.attachShadow({ mode: "open" });
    return mountSales(root, accountingUrl);
  }, [accountingUrl]);
  useEffect(() => {
    host.current?.shadowRoot?.dispatchEvent(new Event("sales-location"));
  }, [params]);
  return <div ref={host} className="sales-host min-w-0" />;
}

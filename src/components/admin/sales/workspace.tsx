"use client";
import { useEffect, useRef } from "react";
import { mountSales } from "./sales";

export function SalesWorkspace({ accountingUrl }: { accountingUrl: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current!;
    const root = node.shadowRoot ?? node.attachShadow({ mode: "open" });
    return mountSales(root, accountingUrl);
  }, [accountingUrl]);
  return <div ref={host} className="sales-host min-w-0" />;
}

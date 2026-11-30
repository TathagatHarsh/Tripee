"use client";
import Link from "next/link";
import type { ComponentProps } from "react";

/**
 * A link inside a popover that closes it. A search-param-only navigation
 * (/shop → /shop?category=…) re-renders without unmounting the popover, so
 * it would otherwise stay open over the page it just changed.
 */
export function PopoverLink({ closes, onClick, ...props }: ComponentProps<typeof Link> & { closes: string }) {
  return (
    <Link
      {...props}
      onClick={(e) => {
        onClick?.(e);
        document.getElementById(closes)?.hidePopover();
      }}
    />
  );
}

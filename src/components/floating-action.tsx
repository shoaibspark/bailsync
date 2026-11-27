"use client"

import Link from "next/link"
import type { ButtonHTMLAttributes, ComponentProps } from "react"
import { cn } from "@/lib/utils"

/**
 * Primary mobile action. Floats above the fixed bottom navigation, inset from
 * the right edge and lifted past the home indicator, so it never collides with
 * the tab bar or the device safe area. Header buttons take over from `sm` up.
 */
const floatingClass =
  "fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-4 z-40 inline-flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/30 transition hover:bg-primary/90 active:scale-95 disabled:pointer-events-none disabled:opacity-50 sm:hidden [&_svg]:size-6"

export function FloatingActionLink({ className, ...props }: ComponentProps<typeof Link>) {
  return <Link className={cn(floatingClass, className)} {...props} />
}

export function FloatingActionButton({ className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={cn(floatingClass, className)} {...props} />
}

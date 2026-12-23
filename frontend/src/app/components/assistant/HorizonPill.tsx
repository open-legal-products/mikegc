"use client";

import type { ReactElement } from "react";
import Link from "next/link";
import { Sunrise, X } from "lucide-react";
import { horizonUpdateHref } from "../horizon/horizonRoutes";

/**
 * The pill for the horizon update a chat message is about, which opens the
 * update: in the composer (with `onRemove`) and on the sent message (without).
 */
export function HorizonPill({
    update,
    onRemove,
}: {
    update: { id: string; title: string };
    onRemove?: () => void;
}): ReactElement {
    return (
        <div
            className={`inline-flex items-center gap-1 rounded-full border bg-teal-700 py-0.5 text-xs text-white shadow ${
                onRemove
                    ? "border-white/20 pl-2.5 pr-1"
                    : "border-teal-700 pl-2 pr-2.5"
            }`}
        >
            <Link
                href={horizonUpdateHref(update.id)}
                title={update.title}
                aria-label={`Open update ${update.title}`}
                // From the composer in a tab of its own, so the draft isn't lost.
                {...(onRemove ? { target: "_blank", rel: "noopener" } : {})}
                className="inline-flex min-w-0 items-center gap-1 rounded-full transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
                <Sunrise aria-hidden="true" className="h-3 w-3 shrink-0" />
                <span className="max-w-[140px] truncate">{update.title}</span>
            </Link>
            {onRemove && (
                <button
                    type="button"
                    onClick={onRemove}
                    aria-label={`Remove update ${update.title}`}
                    className="ml-0.5 rounded-full p-0.5 text-white/60 transition-colors hover:bg-white/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                >
                    <X aria-hidden="true" className="h-2.5 w-2.5" />
                </button>
            )}
        </div>
    );
}

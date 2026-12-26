"use client";

import { useState } from "react";
import { ExternalLink, Globe, X } from "lucide-react";
import type { HorizonSource } from "@mike/contracts";

/** Official sites that keep their icon somewhere other than /favicon.ico. */
const ICON_PATHS: Record<string, string> = {
  "digital-strategy.ec.europa.eu": "/themes/custom/cnt_theme/images/favicons/ec/favicon.ico",
  "www.bis.org": "/themes/custom/bis/favicon.ico",
  "www.cnil.fr": "/themes/custom/bootstrap_cnil/favicon.ico",
  "www.edpb.europa.eu": "/themes/custom/frontend/favicon.ico",
  "www.ema.europa.eu": "/themes/custom/ema_theme/favicon.ico",
  "www.esma.europa.eu": "/themes/custom/esma_webst_theme/favicon.ico",
  "www.hkma.gov.hk": "/favicon.jpg",
};

/**
 * Where a site's own icon is. Asked of the site itself, so that no icon
 * service learns which sources a person follows.
 */
export function siteIcon(url: string): string | null {
  try {
    const { host } = new URL(url);
    return host ? `https://${host}${ICON_PATHS[host] ?? "/favicon.ico"}` : null;
  } catch {
    return null;
  }
}

/** A site's icon in a small circle, or a globe when it has none to show. */
function SiteIcon({ url }: { url: string }) {
  const icon = siteIcon(url);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span
      aria-hidden="true"
      className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white"
    >
      {icon && failed !== icon ? (
        // Any site's icon, at the size it comes in: nothing to optimize.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={icon}
          alt=""
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
          onError={() => setFailed(icon)}
        />
      ) : (
        <Globe className="h-3 w-3 text-gray-400" />
      )}
    </span>
  );
}

/** A source by name and icon, linked to its page. With `onRemove`, one being chosen. */
export function HorizonSourcePill({
  source,
  onRemove,
}: {
  source: HorizonSource;
  onRemove?: () => void;
}) {
  return (
    <span className="inline-flex max-w-full items-center rounded-full bg-gray-100 text-xs text-gray-700 transition-colors hover:bg-gray-200">
      <a
        href={source.url}
        title={source.url}
        target="_blank"
        rel="noopener noreferrer"
        className={`flex min-w-0 items-center gap-1.5 rounded-full py-1 pl-1.5 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${onRemove ? "pr-1" : "pr-2.5"}`}
      >
        <SiteIcon url={source.url} />
        <span className="min-w-0 [overflow-wrap:anywhere]">{source.name}</span>
        {!onRemove && <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />}
      </a>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${source.name}`}
          title="Remove"
          onClick={onRemove}
          className="mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-gray-400 transition-colors hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
        >
          <X aria-hidden="true" className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}

import type { ReactNode } from "react";
import { LIQUID_GLASS_FLAT_CLASS } from "@/app/components/ui/liquid-surface";

/**
 * An item and its details, centred together, inside an `@container`. Details come first on narrow
 * screens; on wide ones they sit on the right and stay in place while the
 * page scrolls, scrolling on their own only when taller than the window.
 * Without details, the item is one centred column.
 */
export function DetailColumns({
  title,
  details,
  children,
}: {
  /** Sits above the item, so the sidebar's top lines up with the first card. */
  title?: ReactNode;
  details?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto [overflow-wrap:anywhere]">
      <div className={`mx-auto grid w-full gap-5 px-3 pb-8 pt-2 md:px-6.5 ${
          details
            ? "max-w-[68rem] @[52rem]:grid-cols-[minmax(0,1fr)_18rem] @[52rem]:items-start"
            : "max-w-[50rem] grid-cols-[minmax(0,1fr)]"
        }`}>
        {title && (
          <div className="min-w-0 @[52rem]:col-start-1 @[52rem]:row-start-1">
            {title}
          </div>
        )}
        {/* The panel is the flat glass surface itself, so scrolling its
            content never clips the surface's shadow. */}
        {details && (
          <div
            className={`min-w-0 rounded-xl ${LIQUID_GLASS_FLAT_CLASS} @[52rem]:sticky @[52rem]:top-2 @[52rem]:col-start-2 @[52rem]:row-start-2 @[52rem]:max-h-[calc(100dvh-8rem)] @[52rem]:overflow-y-auto`}
          >
            {details}
          </div>
        )}
        <div className="min-w-0 space-y-5 @[52rem]:col-start-1 @[52rem]:row-start-2">
          {children}
        </div>
      </div>
    </div>
  );
}

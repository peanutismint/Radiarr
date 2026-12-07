import { useRef, useState, type ReactNode } from 'react';

/**
 * A scrolling box with a drag handle underneath, so long lists (artists, albums, genres)
 * can be pulled taller for easier picking. Works with a mouse and on touch screens.
 * The chosen height is remembered per box on this browser.
 */
export function ResizableBox({
  storageKey,
  defaultMaxHeight,
  className,
  children,
}: {
  storageKey: string;
  /** Height limit before the user resizes (the box shrinks to fit shorter lists). */
  defaultMaxHeight: number;
  className: string;
  children: ReactNode;
}) {
  const key = `radiarr.boxHeight.${storageKey}`;
  const [height, setHeight] = useState<number | null>(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      return Number.isFinite(saved) && saved > 0 ? saved : null;
    } catch {
      return null;
    }
  });
  const boxRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);

  const clamp = (h: number) =>
    Math.round(Math.max(64, Math.min(h, Math.max(160, window.innerHeight * 0.8))));

  const save = (h: number | null) => {
    try {
      if (h === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(h));
    } catch {
      // Storage unavailable: the size just isn't remembered.
    }
  };

  return (
    <div>
      <div
        ref={boxRef}
        className={`overflow-y-auto ${className}`}
        style={height ? { height } : { maxHeight: defaultMaxHeight }}
      >
        {children}
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Drag to resize list"
        title="Drag to resize (double-click to reset)"
        className="group flex justify-center items-center h-3 cursor-ns-resize select-none touch-none"
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = {
            startY: e.clientY,
            startHeight: boxRef.current?.getBoundingClientRect().height ?? defaultMaxHeight,
          };
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current;
          if (!drag) return;
          setHeight(clamp(drag.startHeight + (e.clientY - drag.startY)));
        }}
        onPointerUp={(e) => {
          if (!dragRef.current) return;
          dragRef.current = null;
          e.currentTarget.releasePointerCapture(e.pointerId);
          setHeight((h) => {
            save(h);
            return h;
          });
        }}
        onDoubleClick={() => {
          setHeight(null);
          save(null);
        }}
      >
        <span className="block w-10 h-1 rounded-full bg-zinc-300 dark:bg-zinc-700 group-hover:bg-indigo-400 transition-colors" />
      </div>
    </div>
  );
}

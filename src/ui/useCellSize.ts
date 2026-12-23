import { useEffect, useState } from "react";

/**
 * Editor pixel size: as large as fits the window, between 4 and 24 screen px,
 * so small tiles take about as much room as large ones.
 */
export function useCellSize(tileSize: number) {
  const [size, setSize] = useState(() => cellSizeFor(tileSize));
  useEffect(() => {
    const onResize = () => setSize(cellSizeFor(tileSize));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [tileSize]);
  return size;
}

function cellSizeFor(tileSize: number) {
  const room = Math.min(window.innerHeight - 416, window.innerWidth - 480, 448);
  // Two more than the tile, for the border of neighboring pixels.
  return Math.max(4, Math.min(24, Math.floor(room / (tileSize + 2))));
}

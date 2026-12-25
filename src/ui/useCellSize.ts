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
  const { innerWidth, innerHeight } = window;
  // The options are next to the canvas, or under it in narrow windows.
  const width =
    innerWidth < 650 ? innerWidth - 100 : Math.max(300, innerWidth - 560);
  const room = Math.min(innerHeight - 416, width, 448);
  // Two more than the tile, for the border of neighboring pixels.
  return Math.max(4, Math.min(24, Math.floor(room / (tileSize + 2))));
}

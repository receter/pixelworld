import { useEffect, useState } from "react";

/**
 * For buttons that need a second click: the first one arms them, for a few
 * seconds.
 */
export function useArmed(ms = 3000) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), ms);
    return () => clearTimeout(timer);
  }, [armed, ms]);
  return [armed, setArmed] as const;
}

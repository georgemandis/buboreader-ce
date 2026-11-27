import { useEffect, useState } from "react";
import { useStdout } from "ink";

// Live terminal size. Ink re-lays out its existing tree on 'resize', but React
// components that read stdout.columns/rows during render would otherwise keep
// stale values until something else re-rendered them.
export function useTerminalSize(): { columns: number; rows: number } {
  const { stdout } = useStdout();
  const read = () => ({ columns: stdout?.columns ?? 80, rows: stdout?.rows ?? 24 });
  const [size, setSize] = useState(read);
  useEffect(() => {
    if (!stdout) return;
    const onResize = () => setSize(read());
    stdout.on("resize", onResize);
    return () => { stdout.off("resize", onResize); };
  }, [stdout]);
  return size;
}

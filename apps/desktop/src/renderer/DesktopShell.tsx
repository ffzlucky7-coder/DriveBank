import React, { useCallback, useEffect, useState } from "react";
import { DriveBankApp } from "@/components/DriveBankApp";
import type { DesktopBridgeHandle, DesktopStateSnapshot } from "@/components/glass/SyncAndDriveView";

declare global {
  interface Window {
    drivebankDesktop?: DesktopBridgeHandle;
  }
}

export function DesktopShell() {
  const [desktopState, setDesktopState] = useState<DesktopStateSnapshot | null>(null);
  const bridge = typeof window !== "undefined" ? window.drivebankDesktop : undefined;

  const reloadNativeState = useCallback(async () => {
    if (!bridge) return;
    try {
      const snap = await bridge.getState();
      setDesktopState(snap);
    } catch {
      // Ignore transient IPC error
    }
  }, [bridge]);

  useEffect(() => {
    void reloadNativeState();
    // Event-driven native updates — ZERO polling loops or main-thread stalls!
    const unsubscribe = bridge?.onStateUpdated?.((snap) => {
      setDesktopState(snap);
    });
    return () => {
      unsubscribe?.();
    };
  }, [bridge, reloadNativeState]);

  return (
    <DriveBankApp
      desktopBridge={bridge}
      desktopState={desktopState}
      onReloadDesktopState={reloadNativeState}
    />
  );
}

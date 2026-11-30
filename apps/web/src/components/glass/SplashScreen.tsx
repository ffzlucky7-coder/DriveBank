"use client";

import React from "react";
import { motion } from "framer-motion";
import { AlertCircle, ArrowRight, RefreshCw, Server } from "lucide-react";
import { AmbientMesh, AppleSprings, CapsuleButton, IconTile } from "@/components/apple/LiquidPrimitives";
import { BrandMark } from "./BrandMark";

export interface SplashScreenProps {
  stageLabel: string;
  serverUrl?: string;
  error?: string | null;
  isDesktop?: boolean;
  onRetry?: () => void;
  onChangeServer?: () => void;
}

export function SplashScreen({
  stageLabel,
  serverUrl,
  error,
  isDesktop,
  onRetry,
  onChangeServer,
}: SplashScreenProps) {
  return (
    <div className="apple-canvas relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6">
      <AmbientMesh />
      {isDesktop && <div className="app-drag-region fixed inset-x-0 top-0 h-11" />}

      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={AppleSprings.glass}
        className="db-glass-panel relative z-10 w-full max-w-[400px] overflow-hidden rounded-[32px] p-8 text-center"
      >
        <div
          aria-hidden="true"
          className="db-animate-sweep pointer-events-none absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-transparent via-white/30 to-transparent dark:via-[#0A84FF]/15"
        />

        <div className="mx-auto mb-5 flex h-[84px] w-[84px] items-center justify-center rounded-[26px] border border-black/[0.06] bg-black/[0.03] p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:border-white/[0.10] dark:bg-white/[0.05] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
          <BrandMark className="h-16 w-16" animated />
        </div>

        <div className="inline-flex items-center gap-2">
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#111113] dark:text-white">
            DriveBank
          </h1>
          <span className="rounded-full bg-[#0A84FF]/[0.12] px-2.5 py-0.5 text-[11px] font-bold text-[#0A84FF]">
            V3.0
          </span>
        </div>

        <p className="mt-1 text-xs font-medium text-[#6E6E73] dark:text-[#8E8E93]">
          All your drives. One intelligent workspace.
        </p>

        {!error ? (
          <div className="mt-7 space-y-3">
            <div className="inline-flex items-center gap-2.5 rounded-full border border-black/[0.08] bg-black/[0.035] px-4 py-2 text-xs font-semibold text-[#111113] dark:border-white/[0.10] dark:bg-white/[0.06] dark:text-white">
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#0A84FF]" />
              <span>{stageLabel}</span>
            </div>
            {serverUrl && (
              <div className="truncate font-mono text-[11px] text-[#8E8E93] dark:text-[#636366]">
                {serverUrl}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-6 space-y-4 text-left">
            <div className="flex items-start gap-3 rounded-[20px] border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 p-3.5 text-xs text-[#111113] dark:text-white">
              <IconTile tone="orange" size="sm" className="mt-0.5">
                <AlertCircle className="h-3.5 w-3.5" />
              </IconTile>
              <div className="min-w-0">
                <div className="font-semibold">Could not reach DriveBank server</div>
                <div className="mt-0.5 break-words text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                  {error}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {onRetry && (
                <CapsuleButton type="button" variant="primary" onClick={onRetry} className="flex-1">
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Connection
                </CapsuleButton>
              )}
              {onChangeServer && (
                <CapsuleButton type="button" variant="secondary" onClick={onChangeServer} className="flex-1">
                  <Server className="h-3.5 w-3.5" />
                  Configure Server
                  <ArrowRight className="h-3.5 w-3.5" />
                </CapsuleButton>
              )}
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}

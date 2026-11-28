"use client";

import React from "react";
import { AlertCircle, ArrowRight, RefreshCw, Server } from "lucide-react";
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
      {isDesktop && <div className="app-drag-region fixed inset-x-0 top-0 h-11" />}

      <div className="db-glass-panel db-animate-enter relative w-full max-w-md overflow-hidden rounded-[30px] p-8 text-center">
        {/* Subtle specular light sweep */}
        <div
          aria-hidden="true"
          className="db-animate-sweep pointer-events-none absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-transparent via-white/30 to-transparent dark:via-[#0A84FF]/15"
        />

        <div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-[24px] bg-black/[0.04] p-2 dark:bg-white/[0.06]">
          <BrandMark className="h-16 w-16" animated />
        </div>

        <div className="inline-flex items-center gap-2">
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-ink dark:text-slate-50">
            DriveBank
          </h1>
          <span className="rounded-full bg-glacier-500/12 px-2.5 py-0.5 text-[11px] font-bold text-glacier-600 dark:bg-glacier-400/15 dark:text-glacier-300">
            V3.0
          </span>
        </div>

        <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
          All your drives. One intelligent workspace.
        </p>

        {!error ? (
          <div className="mt-7 space-y-3">
            <div className="inline-flex items-center gap-2.5 rounded-2xl border border-slate-200/80 bg-crystal/80 px-4 py-2.5 text-xs font-semibold text-ink dark:border-slate-700/80 dark:bg-night-900/75 dark:text-slate-200">
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-glacier-500" />
              <span>{stageLabel}</span>
            </div>
            {serverUrl && (
              <div className="truncate font-mono text-[11px] text-slate-400">
                {serverUrl}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-6 space-y-4 text-left">
            <div className="rounded-2xl border border-amber-300/70 bg-amber-50/90 p-3.5 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/45 dark:text-amber-200">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <div className="font-bold">Could not reach DriveBank server</div>
                  <div className="mt-0.5 text-[11px] opacity-90">{error}</div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {onRetry && (
                <button type="button" onClick={onRetry} className="db-btn-primary flex-1">
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Connection
                </button>
              )}
              {onChangeServer && (
                <button type="button" onClick={onChangeServer} className="db-btn-secondary flex-1">
                  <Server className="h-3.5 w-3.5" />
                  Configure Server
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

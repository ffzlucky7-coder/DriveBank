import React from "react";
import ReactDOM from "react-dom/client";
import "@/app/globals.css";
import { DesktopShell } from "./DesktopShell";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <DesktopShell />
  </React.StrictMode>
);

import { Books } from "./Sync";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) throw new Error("missing app root element");

createRoot(rootEl).render(<StrictMode><Books><div className="min-h-screen"><App /></div></Books></StrictMode>);

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@airbeam/ui/styles.css";
import "./site.css";
import { Website } from "./Website";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Website />
  </StrictMode>
);

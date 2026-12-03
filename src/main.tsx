import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PainterApp } from "@/components/painter/PainterApp";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PainterApp />
  </StrictMode>,
);

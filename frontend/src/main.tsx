import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, HashRouter } from "react-router-dom";
import "./index.css";
import App from "./App.tsx";
import { AuthProvider } from "./auth/AuthStore";

const Router = import.meta.env.VITE_SHOWCASE === "true" ? HashRouter : BrowserRouter;

document.documentElement.style.setProperty(
  "--black-dog-face-image",
  `url("${import.meta.env.BASE_URL}black-dog-face.png")`,
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Router>
      <AuthProvider>
        <App />
      </AuthProvider>
    </Router>
  </StrictMode>
);

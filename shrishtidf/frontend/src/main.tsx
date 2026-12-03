import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import App from "./App";
import { CustomerAuthProvider } from "./context/customer-auth-context";
import { MilkFillLoader } from "./components/MilkFillLoader";
import { Toaster } from "./components/ui/sonner";
import { installSessionHeader } from "./lib/api/client";
import "./styles.css";

installSessionHeader();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <MilkFillLoader>
        <CustomerAuthProvider>
          <App />
          <Toaster position="top-center" richColors />
        </CustomerAuthProvider>
      </MilkFillLoader>
    </BrowserRouter>
  </StrictMode>,
);

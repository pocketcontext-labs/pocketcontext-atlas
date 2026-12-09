import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { applyColorScheme, getInitialColorScheme } from "./theme";
import "./styles.css";

applyColorScheme(getInitialColorScheme());

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

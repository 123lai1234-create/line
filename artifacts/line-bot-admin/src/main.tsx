import { createRoot } from "react-dom/client";
import { setBaseUrl } from "@workspace/api-client-react";
import App from "./App";
import "./index.css";

// 面板掛在子路徑時（例如 donttalk.pages.dev/line-admin），API 也要打同一個前綴；
// BASE_URL 為根目錄 "/" 時轉成空字串，行為與原本相同。
setBaseUrl(import.meta.env.BASE_URL.replace(/\/$/, ""));

createRoot(document.getElementById("root")!).render(<App />);

import { useEffect, useState } from "react";
import type { HealthResponse } from "@cleanbot/shared";

export default function App() {
  const [apiStatus, setApiStatus] = useState("Connecting to API…");

  useEffect(() => {
    const apiUrl = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:3001";
    fetch(`${apiUrl}/health`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`API returned ${response.status}`);
        return response.json() as Promise<HealthResponse>;
      })
      .then((health) => setApiStatus(`API ${health.status}`))
      .catch(() => setApiStatus("API unavailable"));
  }, []);

  return <main className="page">
    <header><div className="brand-mark">C</div><div><p className="eyebrow">AUTONOMOUS HOME CARE</p><h1>CleanBot AI</h1></div><span className="api-status">● {apiStatus}</span></header>
    <section className="welcome"><p className="eyebrow">PROJECT FOUNDATION · M1</p><h2>Your home, ready for a cleaner.</h2><p>The dashboard will take shape as the simulator and agent arrive in later milestones.</p></section>
    <section className="panels"><article><span className="icon">⌂</span><h3>House map</h3><p>The room grid and robot view will appear here.</p><div className="placeholder-map"><span>SIMULATION MAP</span></div></article><article><span className="icon">✦</span><h3>Talk to CleanBot</h3><p>Natural language control will be available once the agent is connected.</p><div className="disabled-input">Ask CleanBot to clean a room… <span>↗</span></div></article></section>
    <footer>CleanBot AI <span>·</span> A learning project in autonomous agents</footer>
  </main>;
}

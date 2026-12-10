import { useEffect, useReducer } from "react";
import { dashboardReducer, initialDashboardState } from "../lib/dashboard-state.js";
import { DashboardSocket, websocketUrl } from "../lib/dashboard-socket.js";

export function useDashboardFeed() {
  const [state, dispatch] = useReducer(dashboardReducer, initialDashboardState);
  useEffect(() => {
    const apiUrl = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:3001";
    const socket = new DashboardSocket(
      websocketUrl(apiUrl),
      (event) => dispatch({ type: "event", event }),
      (status) => dispatch({ type: "connection", status }),
    );
    socket.start();
    return () => socket.stop();
  }, []);
  return state;
}

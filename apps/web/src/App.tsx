import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { AgentChatResponse, AgentToolCallRecord, AutonomousTaskSnapshot, CleaningSessionRecord } from "@cleanbot/shared";
import { HouseMapCanvas } from "./components/HouseMapCanvas.js";
import { useDashboardFeed } from "./hooks/useDashboardFeed.js";
import { cleanBotApi } from "./lib/api.js";

interface ChatMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly toolCalls?: readonly AgentToolCallRecord[];
  readonly failed?: boolean;
}

const heldTaskStatuses = new Set(["idle", "planning", "navigating", "cleaning", "returning_to_dock", "charging", "paused", "blocked"]);

export default function App() {
  const feed = useDashboardFeed();
  const snapshot = feed.snapshot;
  const [messages, setMessages] = useState<readonly ChatMessage[]>([]);
  const [instruction, setInstruction] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [taskBusy, setTaskBusy] = useState<string | null>(null);
  const [taskOverride, setTaskOverride] = useState<AutonomousTaskSnapshot | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sessions, setSessions] = useState<readonly CleaningSessionRecord[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => setTaskOverride(null), [snapshot?.task?.id, snapshot?.task?.updatedAt]);
  useEffect(() => {
    void cleanBotApi.recentSessions().then(setSessions).catch((error: unknown) => setHistoryError(error instanceof Error ? error.message : "History unavailable."));
  }, []);

  const dirtCount = useMemo(() => snapshot?.environment.grid.flat().filter((cell) => cell.kind === "floor" && cell.dirty).length ?? 0, [snapshot]);
  const task = taskOverride ?? snapshot?.task ?? null;
  const initialTaskCells = task === null ? 0 : task.cleanedCells + dirtCount;
  const progress = task === null || initialTaskCells === 0 ? 0 : Math.round(task.cleanedCells / initialTaskCells * 100);
  const robotStatus = snapshot?.robot.status ?? "offline";
  const battery = snapshot?.robot.batteryPercent ?? 0;
  const taskOwnsSlot = task !== null && heldTaskStatuses.has(task.status);
  const busyTask = task !== null && ["planning", "navigating", "cleaning", "returning_to_dock", "charging"].includes(task.status);

  const startTask = async (): Promise<void> => {
    if (taskBusy !== null || taskOwnsSlot) return;
    setTaskBusy("start");
    setNotice(null);
    try {
      const created = await cleanBotApi.createTask({ kind: "clean_house_and_return" });
      showTaskResult(created, "Autonomous cleaning started.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not start the cleaning task.");
    } finally {
      setTaskBusy(null);
    }
  };

  const taskAction = async (action: "pause" | "resume" | "cancel"): Promise<void> => {
    if (task === null || taskBusy !== null) return;
    setTaskBusy(action);
    setNotice(null);
    try {
      const updated = await cleanBotApi.taskAction(task.id, action);
      showTaskResult(updated, `Task ${action} request accepted.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : `Could not ${action} the task.`);
    } finally {
      setTaskBusy(null);
    }
  };

  const inspectTask = async (): Promise<void> => {
    if (task === null || taskBusy !== null) return;
    setTaskBusy("inspect");
    setNotice(null);
    try {
      showTaskResult(await cleanBotApi.getTask(task.id), "Task status refreshed from the API.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not inspect the task.");
    } finally {
      setTaskBusy(null);
    }
  };

  const sendInstruction = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const text = instruction.trim();
    if (text.length === 0 || chatBusy) return;
    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: "user", text };
    setMessages((current) => [...current, userMessage]);
    setInstruction("");
    setChatBusy(true);
    try {
      const response = await cleanBotApi.chat(text);
      appendChatResponse(response);
    } catch (error) {
      setMessages((current) => [...current, {
        id: crypto.randomUUID(), role: "assistant",
        text: error instanceof Error ? error.message : "CleanBot could not process that request.", failed: true,
      }]);
    } finally {
      setChatBusy(false);
    }
  };

  const appendChatResponse = (response: AgentChatResponse): void => {
    setMessages((current) => [...current, {
      id: crypto.randomUUID(), role: "assistant", text: response.reply, toolCalls: response.toolCalls,
    }]);
  };

  const showTaskResult = (updatedTask: AutonomousTaskSnapshot, message: string): void => {
    setTaskOverride(updatedTask);
    setNotice(message);
  };

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-mark">C</div><div><div className="brand-name">cleanbot<span>®</span></div><div className="brand-subtitle">HOME ROBOTICS CONTROL</div></div></div>
      <div className="system-state"><span className={`status-light ${feed.connection === "connected" ? "online" : ""}`} />
        <span>{feed.connection === "connected" ? "SYSTEM ONLINE" : feed.connection === "reconnecting" ? "RECONNECTING" : feed.connection === "offline" ? "OFFLINE" : "CONNECTING"}</span>
        <span className="top-divider" />
        <span className="robot-label">UNIT <strong>CB-01</strong></span>
      </div>
    </header>

    <div className="dashboard-grid">
      <section className="map-panel panel">
        <div className="panel-heading map-heading">
          <div><div className="section-label">LIVE SIMULATION</div><h1>Home overview</h1></div>
          <div className="map-live"><span className="live-dot" /> LIVE <span className="map-coordinates">{snapshot ? `${snapshot.environment.width} × ${snapshot.environment.height} GRID` : "WAITING FOR SNAPSHOT"}</span></div>
        </div>
        <HouseMapCanvas snapshot={snapshot} />
        <div className="map-legend">
          <span><i className="legend-dock" /> Dock</span><span><i className="legend-bot" /> Robot</span>
          <span><i className="legend-dirt" /> Dirt</span><span><i className="legend-obstacle" /> Furniture</span><span><i className="legend-route" /> Route</span>
        </div>
        <div className="map-foot"><span><b className="foot-square" /> {snapshot?.environment.rooms.length ?? 0} rooms mapped</span><span>GRID NAVIGATION · AUTHORITATIVE SERVER STATE</span></div>
      </section>

      <aside className="side-column">
        <section className="panel robot-panel">
          <div className="panel-heading"><div><div className="section-label">ROBOT STATUS</div><h2>CleanBot 01</h2></div><span className={`robot-pill ${robotStatus}`}>{robotStatus.replaceAll("_", " ")}</span></div>
          <div className="battery-block">
            <div className="battery-meta"><span>BATTERY</span><strong>{snapshot ? `${Math.round(battery)}%` : "—"}</strong></div>
            <div className="battery-track"><span style={{ width: `${battery}%` }} className={battery < 20 ? "low" : ""} /></div>
            <div className="battery-foot"><span>{battery < 20 ? "LOW POWER" : "POWER LEVEL"}</span><span>{snapshot?.robot.status === "charging" ? "CHARGING" : "READY"}</span></div>
          </div>
          <div className="stats-row">
            <div><span>CELLS CLEANED</span><strong>{snapshot?.robot.cleaning.cellsCleaned ?? "—"}</strong></div>
            <div><span>DISTANCE</span><strong>{snapshot?.robot.cleaning.moves ?? "—"}<small> steps</small></strong></div>
            <div><span>LOCATION</span><strong>{currentRoom(snapshot)}</strong></div>
          </div>
          <div className="robot-coordinate"><span>POSITION</span><code>{snapshot ? `X ${snapshot.robot.position.x} · Y ${snapshot.robot.position.y}` : "—"}</code></div>
        </section>

        <section className="panel task-panel">
          <div className="panel-heading"><div><div className="section-label">AUTONOMOUS MISSION</div><h2>{task?.status === "completed" ? "Mission complete" : "House cleaning"}</h2></div>{task ? <button className="refresh-task" aria-label="Inspect task status" disabled={taskBusy !== null} onClick={() => void inspectTask()}>{taskBusy === "inspect" ? <i className="spinner" /> : "↻"}</button> : <span className="task-icon">✳</span>}</div>
          <div className="mission-copy"><div className="mission-status"><span className="mission-dot" /> {task ? task.status.replaceAll("_", " ").toUpperCase() : "NO ACTIVE MISSION"}</div>
            <p>{task?.message ?? "Send CleanBot on an autonomous sweep of every reachable room."}</p>
          </div>
          <div className="progress-meta"><span>MISSION PROGRESS</span><strong>{progress}%</strong></div>
          <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>
          <div className="task-details"><span>{task?.currentObjective ? `Current · ${task.currentObjective.roomName}` : task?.completedRooms.length ? `${task.completedRooms.length} rooms complete` : "Ready for dispatch"}</span><span>{dirtCount} dirty {dirtCount === 1 ? "cell" : "cells"}</span></div>
          <div className="task-actions">
            {!taskOwnsSlot && <button className="primary-button" disabled={taskBusy !== null || feed.connection !== "connected"} onClick={() => void startTask()}>{taskBusy === "start" ? <><i className="spinner" /> STARTING</> : <><span>▶</span> START CLEANING</>}</button>}
            {busyTask && task?.status !== "paused" && <button className="secondary-button" disabled={taskBusy !== null} onClick={() => void taskAction("pause")}>{taskBusy === "pause" ? "PAUSING…" : "Ⅱ PAUSE"}</button>}
            {(task?.status === "paused" || task?.status === "blocked") && <button className="primary-button resume-button" disabled={taskBusy !== null} onClick={() => void taskAction("resume")}>{taskBusy === "resume" ? "RESUMING…" : "▶ RESUME"}</button>}
            {taskOwnsSlot && <button className="cancel-button" disabled={taskBusy !== null} onClick={() => void taskAction("cancel")}>CANCEL</button>}
          </div>
          {notice && <p className="notice" role="status">{notice}</p>}
        </section>
      </aside>

      <section className="panel chat-panel">
        <div className="panel-heading"><div><div className="section-label">NATURAL LANGUAGE CONTROL</div><h2>Talk to your robot</h2></div><div className="ai-badge"><span>✦</span> AI AGENT</div></div>
        <div className="chat-body" aria-live="polite">
          {messages.length === 0 && <div className="chat-empty"><div className="assistant-avatar">✳</div><div><strong>Good day. I’m ready to help.</strong><p>Ask me to clean a room, check my battery, or start a full home sweep.</p><div className="suggestions"><button onClick={() => setInstruction("Clean the entire house and return to the dock.")}>Clean the whole house <span>↗</span></button><button onClick={() => setInstruction("How much battery do you have?")}>Check battery <span>↗</span></button></div></div></div>}
          {messages.map((message) => <div className={`chat-message ${message.role} ${message.failed ? "failed" : ""}`} key={message.id}>
            {message.role === "assistant" && <div className="assistant-avatar small">✳</div>}
            <div className="message-content"><div className="message-role">{message.role === "user" ? "YOU" : "CLEANBOT · AGENT"}</div><p>{message.text}</p>
              {message.toolCalls?.map((call) => <div className={`tool-call ${call.success ? "success" : "failure"}`} key={call.callId}><span>{call.success ? "✓" : "!"}</span><strong>{call.name}</strong><code>{call.success ? "executed" : "needs attention"}</code></div>)}
              {message.toolCalls?.map((call) => <details className="tool-result" key={`${call.callId}-result`}><summary>{call.name} result</summary><pre>{formatToolResult(call.result)}</pre></details>)}
            </div>
          </div>)}
          {chatBusy && <div className="thinking"><span className="assistant-avatar small">✳</span><span className="typing-dots"><i /><i /><i /></span> CleanBot is thinking…</div>}
        </div>
        <form className="chat-form" onSubmit={(event) => void sendInstruction(event)}>
          <input value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="Give CleanBot an instruction…" aria-label="Message CleanBot" disabled={chatBusy} />
          <button type="submit" aria-label="Send message" disabled={chatBusy || instruction.trim().length === 0}>{chatBusy ? <i className="spinner" /> : "↑"}</button>
        </form>
        <div className="chat-note"><span>↳</span> Agent actions are validated by the simulator before execution.</div>
      </section>

      <section className="panel activity-panel">
        <div className="panel-heading"><div><div className="section-label">EVENT STREAM</div><h2>Agent activity</h2></div><span className="event-count">{feed.activities.length.toString().padStart(2, "0")} EVENTS</span></div>
        <div className="activity-list">
          {feed.activities.length === 0 && <div className="activity-empty"><span>⌁</span><p>Agent explanations and tool calls will appear here.</p></div>}
          {[...feed.activities].reverse().slice(0, 6).map(({ activity, timestamp }) => <article className="activity-item" key={`${activity.id}-${activity.status}`}>
            <span className={`activity-indicator ${activity.status}`} />
            <div><div className="activity-title">{activity.status === "started" ? "Instruction received" : activity.status === "failed" ? "Agent request failed" : "Agent response"}<time>{new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></div>
              <p>{activity.status === "started" ? activity.instruction : activity.message}</p>
              {activity.toolCalls?.map((tool) => <span className="activity-tool" key={tool.callId}>{tool.success ? "✓" : "!"} {tool.name}</span>)}
            </div>
          </article>)}
          {feed.errors.slice(-2).map((error, index) => <article className="activity-item error-event" key={`${feed.lastSequence}-${index}`}><span className="activity-indicator failed" /><div><div className="activity-title">Dashboard event</div><p>{error}</p></div></article>)}
        </div>
        <div className="sequence-foot"><span>STREAM VERSION</span><code>#{feed.lastSequence.toString().padStart(5, "0")}</code><span className="sequence-connection">● {feed.connection}</span></div>
      </section>

      <section className="panel history-panel">
        <div className="panel-heading"><div><div className="section-label">PERSISTED RECORDS</div><h2>Cleaning history</h2></div><span className="event-count">{sessions.length} SESSIONS</span></div>
        {historyError ? <p className="history-empty">{historyError}</p> : sessions.length === 0 ? <p className="history-empty">Completed cleaning sessions will appear here.</p> : <div className="history-table">
          {sessions.slice(0, 8).map((session) => <article className="history-row" key={session.id}>
            <div><strong>{session.roomsVisited.length ? session.roomsVisited.join(", ") : "House sweep"}</strong><span>{new Date(session.startedAt).toLocaleString()} · {durationText(session.startedAt, session.finishedAt)}</span></div>
            <span className={`history-status ${session.status}`}>{session.status.replaceAll("_", " ")}</span>
            <span>{session.cellsCleaned} cells</span>
            <span>{session.finalBattery === null ? "—" : `${Math.round(session.initialBattery - session.finalBattery)}% used`}</span>
          </article>)}
        </div>}
      </section>
    </div>
    <footer><span>CB</span> CLEANBOT AI <i /> DETERMINISTIC SIMULATION · M6 DASHBOARD</footer>
  </main>;
}

function currentRoom(snapshot: ReturnType<typeof useDashboardFeed>["snapshot"]): string {
  if (snapshot === null) return "—";
  const { x, y } = snapshot.robot.position;
  const roomId = snapshot.environment.grid[y]?.[x]?.roomId;
  return snapshot.environment.rooms.find((room) => room.id === roomId)?.name ?? "Hallway";
}

function formatToolResult(result: unknown): string {
  const serialized = JSON.stringify(result, null, 2);
  return serialized.length > 900 ? `${serialized.slice(0, 900)}…` : serialized;
}

function durationText(startedAt: string, finishedAt: string | null): string {
  if (finishedAt === null) return "in progress";
  const elapsedMinutes = Math.max(0, Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 60_000));
  return elapsedMinutes < 1 ? "<1 min" : `${elapsedMinutes} min`;
}

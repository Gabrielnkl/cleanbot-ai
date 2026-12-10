import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from "react";
import type { DashboardSnapshot } from "@cleanbot/shared";
import { renderHouseMap, toHouseMapModel, type MapTransform } from "../map/renderer.js";

interface HouseMapCanvasProps {
  readonly snapshot: DashboardSnapshot | null;
  readonly className?: string;
}

export function HouseMapCanvas({ snapshot, className }: HouseMapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previousPosition = useRef<{ x: number; y: number } | null>(null);
  const heading = useRef(-Math.PI / 2);
  const frameRef = useRef<number | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragOrigin, setDragOrigin] = useState<{ pointerId: number; x: number; y: number; panX: number; panY: number } | null>(null);
  const [animatedPosition, setAnimatedPosition] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (snapshot === null) return;
    const next = snapshot.robot.position;
    const previous = previousPosition.current;
    previousPosition.current = next;
    if (previous === null || (Math.abs(next.x - previous.x) + Math.abs(next.y - previous.y)) !== 1) {
      const nextPathCell = snapshot.navigation?.remainingPath[0];
      if (nextPathCell !== undefined && Math.abs(nextPathCell.x - next.x) + Math.abs(nextPathCell.y - next.y) === 1) {
        heading.current = Math.atan2(nextPathCell.y - next.y, nextPathCell.x - next.x);
      }
      setAnimatedPosition(next);
      return;
    }
    heading.current = Math.atan2(next.y - previous.y, next.x - previous.x);
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    setAnimatedPosition(previous);
    const startedAt = performance.now();
    const animate = (time: number): void => {
      const progress = Math.min(1, (time - startedAt) / 190);
      setAnimatedPosition({
        x: previous.x + (next.x - previous.x) * progress,
        y: previous.y + (next.y - previous.y) * progress,
      });
      if (progress < 1) frameRef.current = requestAnimationFrame(animate);
      else frameRef.current = null;
    };
    frameRef.current = requestAnimationFrame(animate);
  }, [snapshot?.robot.position.x, snapshot?.robot.position.y]);

  useEffect(() => () => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || snapshot === null || size.width === 0 || size.height === 0) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * ratio);
    canvas.height = Math.round(size.height * ratio);
    const context = canvas.getContext("2d");
    if (context === null) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
    const map = toHouseMapModel(snapshot);
    const cellSize = Math.min((size.width - 36) / map.width, (size.height - 36) / map.height) * zoom;
    const transform: MapTransform = {
      cellSize,
      offsetX: (size.width - map.width * cellSize) / 2 + pan.x,
      offsetY: (size.height - map.height * cellSize) / 2 + pan.y,
    };
    renderHouseMap(context, map, transform, animatedPosition ?? snapshot.robot.position, heading.current);
  }, [snapshot, size, zoom, pan, animatedPosition]);

  const handleWheel = (event: WheelEvent<HTMLCanvasElement>): void => {
    event.preventDefault();
    setZoom((current) => Math.max(0.6, Math.min(2.3, current * (event.deltaY < 0 ? 1.08 : 0.92))));
  };
  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragOrigin({ pointerId: event.pointerId, x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y });
  };
  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (dragOrigin === null || dragOrigin.pointerId !== event.pointerId) return;
    setPan({ x: dragOrigin.panX + event.clientX - dragOrigin.x, y: dragOrigin.panY + event.clientY - dragOrigin.y });
  };

  return <div className={`map-canvas-wrap ${className ?? ""}`}>
    <canvas
      ref={canvasRef}
      aria-label="Live top-down map of the CleanBot house"
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={() => setDragOrigin(null)}
      onPointerCancel={() => setDragOrigin(null)}
    />
    <div className="map-controls" aria-label="Map zoom controls">
      <button aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(2.3, value * 1.15))}>+</button>
      <button aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(0.6, value / 1.15))}>−</button>
      <button aria-label="Reset map view" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>⌖</button>
    </div>
  </div>;
}

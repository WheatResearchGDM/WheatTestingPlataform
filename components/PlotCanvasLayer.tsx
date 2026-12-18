'use client';

import { useEffect, useMemo, useRef } from 'react';
import { DomUtil, latLngBounds, type LeafletEvent, type LeafletMouseEvent } from 'leaflet';
import { useMap } from 'react-leaflet';
import type { LayoutPlot, LayoutSettings } from '../domain/layout';
import { plotCellKey } from '../lib/plotIdentity';
import { indexVisiblePlots } from '../lib/visiblePlots';

type Point = [number, number];
type Props = {
  plots: LayoutPlot[];
  settings: Partial<LayoutSettings>;
  center: Point;
  colors: Record<string, string>;
  focused?: string;
  selected?: string;
  fit?: boolean;
  onSelect: (plot: LayoutPlot) => void;
  interactive?: boolean;
  issueColor?: (plot: LayoutPlot) => string;
};

export default function PlotCanvasLayer({ plots, settings, center, colors, focused, selected, fit, onSelect, interactive = true, issueColor }: Props) {
  const map = useMap();
  const data = useMemo(() => indexVisiblePlots(plots, settings),
    [plots, settings.plotLength, settings.plotWidth, settings.gapLength, settings.gapWidth, settings.flipX, settings.flipY, settings.gridBounds]);
  const { width, height, plotWidth, visit } = data;
  const rotation = settings.rotation ?? 0;
  const project = useMemo(() => {
    const angle = rotation * Math.PI / 180;
    const sin = Math.sin(angle), cos = Math.cos(angle);
    const lngUnit = 111111 * Math.cos(center[0] * Math.PI / 180);
    return (x: number, y: number): Point => {
      const a = x - width / 2, b = y - height / 2;
      return [center[0] + (a * sin + b * cos) / 111111, center[1] + (a * cos - b * sin) / lngUnit];
    };
  }, [rotation, center[0], center[1], width, height]);
  const redraw = useRef<(() => void) | null>(null);
  const current = useRef({ colors, focused, selected, issueColor, onSelect, settings, interactive });
  current.current = { colors, focused, selected, issueColor, onSelect, settings, interactive };

  useEffect(() => {
    if (fit && plots.length) map.fitBounds(latLngBounds([project(0, 0), project(width, 0), project(0, height), project(width, height)]), { padding: [24, 24], maxZoom: 21, animate: false });
    else if (fit) map.setView(center, 17, { animate: false });
  }, [fit, map, plots.length > 0, project, width, height, center[0], center[1]]);

  useEffect(() => {
    if (!plots.length) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'field-canvas-layer';
    canvas.setAttribute('aria-hidden', 'true');
    const pane = map.getPane('parcelCanvas') ?? map.createPane('parcelCanvas');
    pane.style.zIndex = '390';
    pane.style.pointerEvents = 'none';
    pane.appendChild(canvas);
    let frame = 0;
    const local = () => {
      const origin = map.getPixelOrigin().add(map.containerPointToLayerPoint([0, 0]));
      const at = (point: Point) => map.project(point).subtract(origin);
      const p = at(project(0, 0)), u = at(project(Math.min(width, 10), 0)), v = at(project(0, Math.min(height, 10)));
      const a = (u.x - p.x) / Math.min(width, 10), b = (u.y - p.y) / Math.min(width, 10);
      const c = (v.x - p.x) / Math.min(height, 10), d = (v.y - p.y) / Math.min(height, 10);
      const determinant = a * d - b * c;
      return { p, a, b, c, d, inverse: (x: number, y: number): Point =>
        [(d * (x - p.x) - c * (y - p.y)) / determinant, (-b * (x - p.x) + a * (y - p.y)) / determinant] };
    };
    const render = () => {
      frame = 0;
      const size = map.getSize();
      if (!size.x || !size.y) return;
      DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
      // A Leaflet pane has no intrinsic size; CSS percentages on the overlay resolve to zero.
      const cssWidth = size.x + 'px', cssHeight = size.y + 'px';
      if (canvas.style.width !== cssWidth) canvas.style.width = cssWidth;
      if (canvas.style.height !== cssHeight) canvas.style.height = cssHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(size.x * dpr), h = Math.round(size.y * dpr);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
      const { p, a, b, c, d, inverse } = local();
      if (!Number.isFinite(a * d - b * c) || Math.abs(a * d - b * c) < Number.EPSILON) return;
      const corners = [inverse(0, 0), inverse(size.x, 0), inverse(size.x, size.y), inverse(0, size.y)];
      const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y);
      const { colors, focused, selected, issueColor, settings } = current.current;
      const pixels = Math.min(Math.hypot(a, b), Math.hypot(c, d));
      ctx.setTransform(a * dpr, b * dpr, c * dpr, d * dpr, p.x * dpr, p.y * dpr);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = Math.min(plotWidth * .72, 12 / pixels) + 'px sans-serif';
      visit(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), ({ plot, x, y, length }) => {
        const id = plot.allocationId ?? plot.trialId;
        if (settings.trialVisibility?.[id] === false) return;
        const highlighted = Boolean(selected) && plotCellKey(plot) === selected;
        ctx.globalAlpha = focused && focused !== id && !highlighted ? .28 : .82;
        ctx.fillStyle = colors[id] ?? (id === 'PULV' ? '#333' : id === 'LNX' ? '#d7b229' : '#8cab95');
        ctx.fillRect(x, y, length, plotWidth);
        const issue = issueColor?.(plot);
        if (highlighted || issue || Math.min(length, plotWidth) * pixels >= 5) {
          ctx.strokeStyle = highlighted ? '#00d4ff' : issue || '#ffffffbf';
          ctx.lineWidth = (highlighted || issue ? 2 : .65) / pixels;
          ctx.strokeRect(x, y, length, plotWidth);
        }
        if (settings.showPlotIds && Math.min(length, plotWidth) * pixels >= 32) {
          ctx.fillStyle = '#14231b'; ctx.fillText(plot.plotId, x + length / 2, y + plotWidth / 2, length);
        }
      });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };
    const click = (event: LeafletEvent) => {
      if (!current.current.interactive) return;
      const { x: screenX, y: screenY } = (event as LeafletMouseEvent).containerPoint;
      const [x, y] = local().inverse(screenX, screenY);
      visit(x, y, x, y, ({ plot, x: left, y: top, length }) => {
        const id = plot.allocationId ?? plot.trialId;
        if (current.current.settings.trialVisibility?.[id] !== false && x >= left && x < left + length && y >= top && y < top + plotWidth) current.current.onSelect(plot);
      });
    };
    redraw.current = schedule;
    map.on('move zoom resize', schedule); map.on('click', click);
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ pan: false, debounceMoveend: true });
      schedule();
    });
    observer.observe(map.getContainer());
    schedule();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame); map.off('move zoom resize', schedule); map.off('click', click);
      canvas.remove(); redraw.current = null;
    };
  }, [map, plots.length, project, visit, plotWidth, width, height]);
  useEffect(() => { redraw.current?.(); }, [colors, focused, selected, settings.showPlotIds, settings.trialVisibility, issueColor]);
  return null;
}

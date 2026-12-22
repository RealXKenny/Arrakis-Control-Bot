import { easternStamp } from "../../../shared/time/eastern.js";
import { createCanvas } from "canvas";
import type { ServerMetrics } from "./serverMetrics.js";
import { metricValue } from "./serverMetrics.js";
import { canvasFont } from "../../../shared/discord/canvasFonts.js";

export function serverUsageImage(metrics: ServerMetrics, server: string): Buffer {
  const canvas = createCanvas(1400, 850);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#111820"; ctx.fillRect(0, 0, 1400, 850);
  ctx.fillStyle = "#8f9bff"; ctx.font = canvasFont("bold 28px"); ctx.fillText("ARRAKIS CONTROL  /  RESOURCE USAGE", 32, 44);
  ctx.fillStyle = "#ccd6df"; ctx.font = canvasFont("17px"); ctx.fillText(`${server.slice(0, 65)}  |  ${metrics.period}  |  ${metrics.aggregation}  |  ET`, 32, 76);
  const times = metrics.graphs.flatMap((graph) => graph.points.map((point) => point.time));
  const min = times.reduce((a, b) => Math.min(a, b), Infinity);
  const max = times.reduce((a, b) => Math.max(a, b), -Infinity);
  const timeLabel = (time: number) => { const local = easternStamp(time * 1000); return metrics.period === "hour" ? local.slice(11, 16) : local.slice(5, 16); };
  metrics.graphs.forEach((graph, index) => {
    const left = 24 + index % 2 * 688, top = 104 + Math.floor(index / 2) * 350;
    ctx.fillStyle = "#1b2530"; ctx.fillRect(left, top, 664, 330);
    ctx.strokeStyle = "#364351"; ctx.strokeRect(left, top, 664, 330);
    ctx.font = canvasFont("bold 21px"); ctx.fillStyle = "#f0f3f6"; ctx.fillText(graph.title, left + 20, top + 34);
    const values = graph.points.flatMap((point) => point.values.filter((value): value is number => value !== null));
    if (!values.length) { ctx.font = canvasFont("17px"); ctx.fillStyle = "#aebbc8"; ctx.fillText(metrics.unavailable ? "Metrics store unavailable" : "No samples for this window", left + 20, top + 167); return; }
    const peak = values.reduce((a, b) => Math.max(a, b), 0);
    const ceiling = graph.unit === "percent" ? Math.max(100, Math.ceil(peak / 25) * 25) : Math.max(1, peak * 1.15);
    const x = left + 96, y = top + 72, width = 542, height = 190;
    ctx.font = canvasFont("12px");
    for (let tick = 0; tick <= 4; tick++) {
      const yy = y + height * tick / 4;
      ctx.strokeStyle = "#34404c"; ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + width, yy); ctx.stroke();
      ctx.fillStyle = "#adbac7"; ctx.textAlign = "right"; ctx.fillText(metricValue(ceiling * (1 - tick / 4), graph.unit), x - 10, yy + 4); ctx.textAlign = "left";
    }
    for (let tick = 0; tick <= 3; tick++) {
      ctx.textAlign = tick === 3 ? "right" : tick === 0 ? "left" : "center";
      ctx.fillStyle = "#adbac7"; ctx.fillText(timeLabel(min + (max - min) * tick / 3), x + width * tick / 3, y + height + 25); ctx.textAlign = "left";
    }
    graph.labels.forEach((label, seriesIndex) => {
      ctx.strokeStyle = graph.colors[seriesIndex]; ctx.lineWidth = 2; ctx.beginPath(); let drawing = false;
      for (const point of graph.points) {
        const value = point.values[seriesIndex];
        if (value === null) { drawing = false; continue; }
        const xx = x + (max === min ? 0.5 : (point.time - min) / (max - min)) * width, yy = y + height * (1 - value / ceiling);
        if (drawing) ctx.lineTo(xx, yy); else { ctx.moveTo(xx, yy); drawing = true; }
        if (graph.points.length === 1) { ctx.fillStyle = graph.colors[seriesIndex]; ctx.fillRect(xx - 2, yy - 2, 4, 4); }
      }
      ctx.stroke();
      const latest = [...graph.points].reverse().find((point) => point.values[seriesIndex] !== null)?.values[seriesIndex];
      ctx.font = canvasFont("14px"); ctx.fillStyle = graph.colors[seriesIndex];
      ctx.fillText(`${label}: ${latest == null ? "unavailable" : metricValue(latest, graph.unit)}`, left + 20 + seriesIndex * 315, top + 310);
    });
  });
  ctx.font = canvasFont("13px"); ctx.fillStyle = "#a0adba"; ctx.fillText("Live Convoy snapshot • Latest available values shown • Gaps are not zero usage", 32, 831);
  return canvas.toBuffer("image/png");
}

/**
 * Alt text for the resource chart (#84): what the image shows, with the latest and peak value of every series in the
 * same units the chart prints, so a screen reader gets the figures a sighted member reads off the picture.
 */
export function serverUsageDescription(metrics: ServerMetrics, server: string): string {
  const head = `Resource usage for ${server.slice(0, 65)}, ${metrics.period} history, ${metrics.aggregation} per bucket, New York time.`;
  if (metrics.unavailable) return `${head} Metrics are unavailable.`;
  const parts = metrics.graphs.map((graph) => {
    const series = graph.labels.map((label, index) => {
      const values = graph.points.map((point) => point.values[index]).filter((value): value is number => value !== null && value !== undefined);
      if (!values.length) return `${label} no samples`;
      const latest = values[values.length - 1]!;
      const peak = values.reduce((a, b) => Math.max(a, b), 0);
      return `${label} latest ${metricValue(latest, graph.unit)}, peak ${metricValue(peak, graph.unit)}`;
    });
    return `${graph.title}: ${series.join("; ")}.`;
  });
  return [head, ...parts].join(" ").slice(0, 1_000);
}


/**
 * Styles for the office overlay, shipped as a string and rendered in a <style>
 * element by the component, so the module needs no CSS pipeline of its own.
 * `--dfo-u` is the size of one logical pixel in CSS pixels; `--dfo-accent` is
 * the brand accent.
 */
export const OFFICE_STYLES = `
.dfo-root {
  position: relative;
  width: 100%;
  height: 100%;
  aspect-ratio: 16 / 9;
  min-height: 270px;
  overflow: hidden;
  --dfo-line: #2B2D36;
  --dfo-paper: #F4F1E6;
  --dfo-attention: #D69A2D;
  --dfo-error: #B5463C;
  --dfo-px: max(1px, var(--dfo-u));
}
.dfo-stage { position: absolute; }
.dfo-canvas {
  display: block;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
  image-rendering: pixelated;
}
.dfo-overlay { position: absolute; inset: 0; }

.dfo-room, .dfo-assistant {
  position: absolute;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.dfo-room { z-index: 1; transition: background-color 120ms ease, box-shadow 120ms ease; }
.dfo-room:hover {
  background: rgba(244, 241, 230, 0.07);
  box-shadow: inset 0 0 0 var(--dfo-px) rgba(244, 241, 230, 0.6);
}
.dfo-room-selected, .dfo-room-selected:hover {
  box-shadow: inset 0 0 0 var(--dfo-px) var(--dfo-accent), inset 0 0 0 calc(var(--dfo-px) * 2) rgba(244, 241, 230, 0.5);
}
.dfo-room:focus { outline: none; }
.dfo-room:focus-visible {
  outline: 2px solid var(--dfo-accent);
  outline-offset: -2px;
  box-shadow: inset 0 0 0 3px rgba(244, 241, 230, 0.9);
  z-index: 4;
}

.dfo-assistant { z-index: 3; overflow: visible; }
.dfo-assistant:hover { box-shadow: 0 0 0 1px rgba(244, 241, 230, 0.75); background: rgba(244, 241, 230, 0.08); }
.dfo-assistant:focus { outline: none; }
.dfo-assistant:focus-visible {
  outline: 2px solid var(--dfo-accent);
  outline-offset: 1px;
  box-shadow: 0 0 0 1px rgba(244, 241, 230, 0.9);
}

.dfo-sign {
  position: absolute;
  z-index: 2;
  display: flex;
  align-items: stretch;
  gap: var(--dfo-px);
  pointer-events: none;
  font-family: "Pixelify Sans", "Pixelify Sans Variable", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-weight: 500;
  line-height: 1.25;
  letter-spacing: 0.02em;
  color: var(--dfo-line);
  white-space: nowrap;
}
.dfo-plaque, .dfo-badge {
  display: inline-flex;
  align-items: center;
  gap: calc(var(--dfo-u) * 1.5);
  min-width: 0;
  padding: 0 calc(var(--dfo-u) * 2);
  border: var(--dfo-px) solid var(--dfo-line);
  background: var(--dfo-paper);
  box-shadow: 0 var(--dfo-px) 0 rgba(43, 45, 54, 0.22);
}
.dfo-plaque-text { overflow: hidden; text-overflow: ellipsis; }
.dfo-badge { flex: none; background: #EBCB85; }
.dfo-dot {
  flex: none;
  width: calc(var(--dfo-u) * 3);
  height: calc(var(--dfo-u) * 3);
  min-width: 4px;
  min-height: 4px;
  border-radius: 50%;
  background: var(--dfo-attention);
  animation: dfo-pulse 2.8s ease-in-out infinite;
}
@keyframes dfo-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}

.dfo-bubble-strip {
  position: absolute;
  z-index: 5;
  display: flex;
  align-items: flex-end;
  pointer-events: none;
}
.dfo-bubble {
  position: relative;
  flex: 0 1 auto;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px 2px 6px;
  border: 1px solid rgba(43, 45, 54, 0.9);
  border-radius: 4px;
  background: var(--dfo-paper);
  color: var(--dfo-line);
  line-height: 1.3;
  font-weight: 500;
  white-space: nowrap;
  box-shadow: 0 1px 0 rgba(43, 45, 54, 0.25);
  pointer-events: auto;
  cursor: pointer;
}
.dfo-bubble::after {
  content: "";
  position: absolute;
  left: clamp(8px, var(--dfo-tail, 50%), calc(100% - 8px));
  bottom: -4px;
  width: 6px;
  height: 6px;
  margin-left: -3px;
  background: var(--dfo-paper);
  border-right: 1px solid rgba(43, 45, 54, 0.9);
  border-bottom: 1px solid rgba(43, 45, 54, 0.9);
  transform: rotate(45deg);
}
.dfo-bubble-text { overflow: hidden; text-overflow: ellipsis; }
.dfo-bubble-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: #4F8F86; }
.dfo-bubble-waiting .dfo-bubble-dot { background: var(--dfo-attention); }
.dfo-bubble-error .dfo-bubble-dot { background: var(--dfo-error); }
.dfo-bubble-paused .dfo-bubble-dot { background: #8A929B; }
.dfo-bubble-error { border-color: var(--dfo-error); }
.dfo-bubble-error::after { border-color: var(--dfo-error); }

.dfo-still .dfo-dot { animation: none; }
.dfo-still .dfo-room { transition: none; }
@media (prefers-reduced-motion: reduce) {
  .dfo-dot { animation: none; }
  .dfo-room { transition: none; }
}
`;

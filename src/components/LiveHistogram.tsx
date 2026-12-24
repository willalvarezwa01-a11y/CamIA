import React from 'react';

interface LiveHistogramProps {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}

/**
 * Lightweight ref-driven histogram canvas drawn directly from ViewfinderCanvas
 * when enabled, avoiding any React state churn or parent re-renders.
 */
export const LiveHistogram: React.FC<LiveHistogramProps> = ({ canvasRef }) => {
  return (
    <div className="rounded-xl border border-white/10 bg-black/50 p-3">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-medium text-zinc-300">Histograma de luz</span>
        <span className="font-mono-tech text-zinc-500">En vivo</span>
      </div>
      <canvas
        ref={canvasRef}
        width={192}
        height={56}
        className="mt-2 h-14 w-full rounded bg-[#070709]"
        role="img"
        aria-label="Histograma de exposición en tiempo real"
      />
    </div>
  );
};

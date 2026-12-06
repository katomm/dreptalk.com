// Marks each .draw-in chart as drawn the first time it scrolls into view, which
// starts its one-off animation (global.css). Only runs when theme-init.js set
// html.draw-ready, otherwise the charts are never hidden in the first place.
// Imported by the chart components themselves, so only pages with a chart load
// it. It scans once at load: every chart is server-rendered today. A chart that
// a client island renders later would need its own initDrawIn call.
//
// The observer watches each chart's parent, never the chart itself. A wipe chart
// starts fully clipped (clip-path inset 100%), and Chrome counts a target's own
// clip-path, so the chart itself would report zero intersection forever.
export function initDrawIn(): void {
  if (!document.documentElement.classList.contains('draw-ready')) return;
  const charts = new Map<Element, Element[]>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        for (const chart of charts.get(entry.target) ?? []) chart.classList.add('is-drawn');
        charts.delete(entry.target);
        io.unobserve(entry.target);
      }
    },
    { threshold: 0.4 },
  );
  for (const el of document.querySelectorAll('.draw-in:not(.is-drawn)')) {
    const watched = el.parentElement ?? el;
    const list = charts.get(watched);
    if (list) list.push(el);
    else {
      charts.set(watched, [el]);
      io.observe(watched);
    }
  }
}

initDrawIn();

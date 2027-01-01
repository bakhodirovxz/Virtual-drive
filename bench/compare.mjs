/** Counts repeat exactly, so any real growth is a change in the scene or the renderer. */
const COUNT_TOLERANCE = 0.02;
/** Times vary between runs, and only mean something on the same machine. */
const TIME_TOLERANCE = 0.25;
/** Below this a difference is measuring noise, whatever its share. */
const TIME_NOISE_MS = 0.5;

const COUNTS = ['drawCalls', 'triangles', 'textureBytes'];
const TIMES = ['frameMs', 'cpuMs', 'simMs'];

/** Compares two reports. Returns what got worse, and what could not be compared. */
export function compare(baseline, current) {
  const regressions = [];
  const notes = [];
  const sameMachine = baseline.machine === current.machine;
  if (!sameMachine) notes.push('Other machine than the baseline: times are not compared.');
  for (const [name, before] of Object.entries(baseline.runs)) {
    const after = current.runs[name];
    if (!after) {
      regressions.push(`${name}: not measured`);
      continue;
    }
    const check = (metric, old, now, worse) => {
      if (worse) regressions.push(`${name}: ${metric} ${old} -> ${now}`);
    };
    for (const metric of COUNTS) {
      const [old, now] = [before[metric], after[metric]];
      check(metric, old, now, now > old * (1 + COUNT_TOLERANCE));
    }
    if (!sameMachine) continue;
    for (const metric of TIMES) {
      const [old, now] = [before[metric].median, after[metric].median];
      check(metric, old, now, now > old * (1 + TIME_TOLERANCE) && now - old > TIME_NOISE_MS);
    }
  }
  return { regressions, notes };
}

// REVIEW-009A independent probe Program. No GODS rules, no RNG draw.
// Final business legality stays here and in the V3 kernel; the UI only
// supplies note/tag/budget through the constrained Bridge.
globalThis.noaAction = {
  run(ctx) {
    const note = String(ctx.params.note ?? '').slice(0, 64);
    const tag = String(ctx.params.tag ?? '').slice(0, 16);
    const budget = Math.max(0, Math.min(100, Number(ctx.params.budget) || 0));
    const prior = ctx.state.extension && ctx.state.extension.probe ? ctx.state.extension.probe : {};
    const count = (Number(prior.count) || 0) + 1;
    ctx.emit({ op: 'set', path: 'extension.probe.count', value: count });
    ctx.emit({ op: 'set', path: 'extension.probe.last', value: { note, tag, budget } });
    return {
      outcome: 'PROBE_OK',
      projection: {
        last: { note, tag, budget },
        count,
        availableActionIds: ['probe.note'],
        marker: note.indexOf('V2') === 0 ? 'v2-interaction' : 'v1-interaction'
      }
    };
  }
};

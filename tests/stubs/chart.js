// Test stub for Chart.js: accepts any config, draws nothing.
(function () {
  const deep = () => new Proxy(function () {}, {
    get: (t, k) => (k in t ? t[k] : (t[k] = deep())),
    set: (t, k, v) => { t[k] = v; return true; },
    apply: () => undefined,
    construct: () => deep(),
  });
  class Chart { constructor(ctx, cfg) { this.config = cfg || {}; this.data = (cfg && cfg.data) || { datasets: [] }; this.options = (cfg && cfg.options) || {}; } destroy() {} update() {} resize() {} }
  Chart.defaults = deep();
  Chart.register = () => {};
  window.Chart = Chart;
})();

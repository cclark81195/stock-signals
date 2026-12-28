// Swing Lab on a wide screen: the headline tiles sit beside the sphere. On smaller screens they go
// back to their usual place in the results. A comment marks each block's home so it can return.
(function () {
  const side = document.getElementById("sw-side");
  if (!side) return;
  const blocks = ["sw-g-all", "sw-g-diag", "sw-g-rot", "sw-vs"].map((id) => {
    const el = document.getElementById(id);
    const home = document.createComment(id);
    el.before(home);
    return { el, home };
  });
  const wide = matchMedia("(min-width: 1200px)");
  const place = () => blocks.forEach(({ el, home }) => { if (wide.matches) side.append(el); else home.after(el); });
  wide.addEventListener("change", place);
  place();
})();

// Minimal renderer for .dc.html mockups, only for taking screenshots.
class DCLogic { constructor(p) { this.props = p || {}; this.state = {}; } setState(s) { Object.assign(this.state, s); } }
function get(scope, path) { return path.trim().split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope); }
function sub(str, scope) {
  const whole = /^\s*\{\{([^}]+)\}\}\s*$/.exec(str);
  if (whole) { const v = get(scope, whole[1]); return v; }
  return str.replace(/\{\{([^}]+)\}\}/g, (_, p) => { const v = get(scope, p); return v == null ? '' : String(v); });
}
function render(node, scope, out) {
  if (node.nodeType === 3) { out.appendChild(document.createTextNode(String(sub(node.textContent, scope) ?? ''))); return; }
  if (node.nodeType !== 1) return;
  const tag = node.localName;
  if (tag === 'helmet') { for (const c of node.childNodes) document.head.appendChild(c.cloneNode(true)); return; }
  if (tag === 'sc-for') {
    const list = sub(node.getAttribute('list'), scope) || [];
    const as = node.getAttribute('as');
    list.forEach((item, i) => { for (const c of node.childNodes) render(c, { ...scope, [as]: item, $index: i }, out); });
    return;
  }
  if (tag === 'sc-if') { if (sub(node.getAttribute('value'), scope)) for (const c of node.childNodes) render(c, scope, out); return; }
  const el = node.namespaceURI === 'http://www.w3.org/2000/svg' ? document.createElementNS(node.namespaceURI, tag) : document.createElement(tag);
  for (const a of node.attributes) { if (a.name.startsWith('on')) continue; const v = sub(a.value, scope); if (v !== undefined && v !== null && v !== false) el.setAttribute(a.name, v); }
  for (const c of node.childNodes) render(c, scope, el);
  out.appendChild(el);
}
document.addEventListener('DOMContentLoaded', () => {
  const x = document.querySelector('x-dc');
  const sc = document.querySelector('script[data-dc-script]');
  const Cls = new Function('DCLogic', sc.textContent + '; return Component;')(DCLogic);
  const vals = new Cls({}).renderVals();
  const t = document.createElement('template'); t.innerHTML = x.innerHTML;
  const frag = document.createDocumentFragment();
  for (const c of t.content.childNodes) render(c, vals, frag);
  x.replaceWith(frag);
  document.body.dataset.ready = '1';
});

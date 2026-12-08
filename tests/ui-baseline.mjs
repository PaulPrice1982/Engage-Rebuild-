import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {widgetHostOrigin} from '../src/lib/widget-origin.js';

// Execute the components' async effects with controlled requests and hook state.
// This checks request/state behaviour; browser layout remains a separate check.
function mount(file, component, invoke, props) {
  const slots = []; let cursor = 0, effects = [], tree;
  const changed = (before, after) => !before || after.some((value, index) => value !== before[index]);
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef(initial) { const index = cursor++; return slots[index] ||= {current: initial}; },
    useCallback(fn, deps) {
      const index = cursor++;
      if (changed(slots[index]?.deps, deps)) slots[index] = {fn, deps};
      return slots[index].fn;
    },
    useEffect(fn, deps) {
      const index = cursor++;
      if (changed(slots[index]?.deps, deps)) {
        slots[index]?.cleanup?.();
        const slot = slots[index] = {deps};
        effects.push(() => { slot.cleanup = fn(); });
      }
    },
  };
  const source = fs.readFileSync(file, 'utf8').replace(/^import .*;\r?\n/gm, '').replace('export default ', '');
  const code = ts.transpileModule(source, {compilerOptions: {jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022}}).outputText;
  const context = vm.createContext({...hooks, base44: {functions: {invoke}}, widgetHostOrigin, BookOpen: 'BookOpen', ExternalLink: 'ExternalLink',
    WidgetChat: 'WidgetChat', React: {createElement: (type, props, ...children) => ({type, props: props || {}, children})}});
  vm.runInContext(code + '\nthis.Component = ' + component, context);
  return {
    render(next = props) { cursor = 0; effects = []; tree = context.Component(next); effects.forEach(fn => fn()); return tree; },
    unmount() { slots.forEach(slot => slot?.cleanup?.()); },
  };
}
function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...tree.children.flatMap(nodes)];
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join('');
  return tree && typeof tree === 'object' ? text(tree.children) : typeof tree === 'string' ? tree : '';
}
const flush = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => {resolve = yes; reject = no;}); return {promise, resolve, reject}; };
const workspace = {id: 'synthetic-A', embed_key: 'synthetic-key-A'};
const leads = 'src/components/conversations/LeadRequests.jsx';
const preview = 'src/components/agent/AgentPlayground.jsx';
globalThis.window = {location: {origin: 'https://engage-dev.example'}};
globalThis.document = {referrer: ''};
assert.equal(widgetHostOrigin(), window.location.origin);
document.referrer = 'https://approved.example/page';
assert.equal(widgetHostOrigin(), 'https://approved.example');
document.referrer = '';

let request = deferred(), calls = [];
const view = mount(leads, 'WorkspaceRequests', (name, body) => { calls.push({name, body}); return request.promise; }, {workspace});
assert.match(text(view.render()), /Loading enquiries/);
assert.doesNotMatch(text(view.render()), /No requests or bookings yet/);
request.reject(Error('Service unavailable')); await flush();
let tree = view.render();
assert.match(text(tree), /could not be loaded/);
assert.doesNotMatch(text(tree), /No requests or bookings yet/);
request = deferred();
const retry = nodes(tree).find(node => node.type === 'button');
const pending = retry.props.onClick();
assert.match(text(view.render()), /Loading enquiries/);
request.resolve({data: {items: []}}); await pending;
tree = view.render();
assert.match(text(tree), /No requests or bookings yet/);
assert.doesNotMatch(text(tree), /could not be loaded/);
assert.equal(calls[0].body.workspaceId, workspace.id);
assert.equal(calls[0].body.action, 'list');

request = deferred();
const loading = retry.props.onClick();
request.resolve({data: {error: 'Backend failed'}}); await loading;
assert.match(text(view.render()), /could not be loaded/);
assert.doesNotMatch(text(view.render()), /No requests or bookings yet/);

// A late request cannot overwrite a more recent retry.
request = deferred(); const old = request;
const first = retry.props.onClick();
request = deferred(); const second = retry.props.onClick();
request.resolve({data: {items: [{id: 'lead-1', name: 'Synthetic visitor', status: 'new'}]}}); await second;
old.resolve({data: {items: []}}); await first;
assert.match(text(view.render()), /Synthetic visitor/);
view.unmount();
const wrapper = mount(leads, 'LeadRequests', () => {}, {workspace});
assert.equal(wrapper.render().props.key, workspace.id);
assert.equal(wrapper.render({workspace: {id: 'synthetic-B'}}).props.key, 'synthetic-B');

request = deferred(); calls = [];
const agent = mount(preview, 'AgentPlayground', (name, body) => {calls.push({name, body}); return request.promise;}, {workspace});
agent.render();
assert.equal(calls[0].name, 'getWidgetConfig');
assert.equal(calls[0].body.hostOrigin, window.location.origin);
assert.equal(calls[0].body.key, workspace.embed_key);
request.reject({response: {data: {error: 'This assistant is paused.'}}}); await flush();
tree = agent.render(); assert.match(text(tree), /This assistant is paused/);
request = deferred();
nodes(tree).find(node => node.type === 'button').props.onClick();
agent.render();
request.resolve({data: {config: {greeting: 'Hello'}}}); await flush();
tree = agent.render();
assert.ok(nodes(tree).some(node => node.type === 'WidgetChat'));
assert.doesNotMatch(text(tree), /This assistant is paused/);
assert.equal(calls.length, 2);
// A parent rerender with equivalent workspace data must not restart the chat.
agent.render({workspace: {...workspace}});
assert.equal(calls.length, 2);
agent.unmount();
const reviewCalls=[];
const reviewer=mount(preview,'AgentPlayground',async(name,body)=>{
 reviewCalls.push({name,body});
 if(name==='getWidgetConfig')return {data:{config:{greeting:'Hello',guidedHandoffEnabled:true}}};
 return {data:{workspaceName:'Blackcaster',groups:[{title:'Appointments',paragraphs:['Book by phone.','Bring an identity document.']}]}};
},{workspace});
reviewer.render();await flush();
tree=reviewer.render();
assert.ok(nodes(tree).some(node=>node.type==='button'&&text(node)==='Review knowledge'));
await nodes(tree).find(node=>node.type==='WidgetChat').props.onKnowledgeReview();
tree=reviewer.render();
assert.equal(reviewCalls.at(-1).body.workspaceId,workspace.id);
assert.equal(reviewCalls.at(-1).body.action,'knowledgeReview');
const report=nodes(tree).find(node=>node.props['aria-label']==='Approved knowledge report');
assert.equal(report.props.readOnly,true);
assert.equal(report.props.value,'Appointments\n\nBook by phone.\n\nBring an identity document.');
reviewer.unmount();
console.log('UI baseline request, loading, empty, error, retry and stale-response checks passed.');

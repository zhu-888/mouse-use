import { computeAccessibleName, getRole, isInaccessible, isSubtreeInaccessible } from "dom-accessibility-api";

const controls = new Set([
  "button", "checkbox", "combobox", "link", "listbox", "menuitem", "menuitemcheckbox",
  "menuitemradio", "option", "radio", "searchbox", "slider", "spinbutton", "switch",
  "tab", "textbox", "treeitem",
]);
const containers = new Set([
  "alertdialog", "article", "complementary", "dialog", "form", "group", "listbox", "main",
  "menu", "navigation", "radiogroup", "region", "search", "table", "tablist", "toolbar",
]);
const readable = new Set(["alert", "heading", "status"]);
const namesFromContent = new Set([
  "button", "checkbox", "heading", "link", "menuitem", "menuitemcheckbox", "menuitemradio",
  "option", "radio", "switch", "tab", "treeitem",
]);
const candidates = [
  "[role]", "a[href]", "button", "input:not([type=hidden])", "select", "textarea",
  "summary", "option", "[contenteditable]:not([contenteditable=false])", "fieldset",
  "form", "section", "main", "dialog", "nav", "article", "aside", "table", "output",
  "h1", "h2", "h3", "h4", "h5", "h6",
].join(",");
const snapshotLimit = 150;
const clean = (value) => String(value ?? "").replace(/\s+/gu, " ").trim();
const fail = (code, message) => { throw new Error(`${code}: ${message}`); };

function checkDeadline(command) {
  if (Number.isFinite(command.deadline) && Date.now() >= command.deadline) {
    fail("EXPIRED", "The control lookup exceeded the command deadline");
  }
}

function roleOf(element) {
  return getRole(element) || (element.isContentEditable || element.type === "password" ? "textbox" : null);
}

function hasExplicitName(element) {
  const ids = clean(element.getAttribute("aria-labelledby"));
  return clean(element.getAttribute("aria-label")) || element.labels?.length ||
    (ids && ids.split(" ").some(id => element.getRootNode().getElementById(id)));
}

// dom-accessibility-api follows assigned slots, but its name-from-content walk
// reads the light children of a shadow host. Compute just that case from the
// rendered subtree. Native form labels and explicit ARIA names stay with the library.
function renderedContentName(element) {
  function content(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches("script,style,template,[inert]")) return "";
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    if (!style.display || style.display === "none" || style.visibility === "hidden" ||
        node.getAttribute("aria-hidden") === "true") return "";
    if (node.localName === "br") return " ";
    let text;
    if (node !== element && (hasExplicitName(node) || node.matches("img,svg,input,textarea,select"))) {
      text = computeAccessibleName(node);
    } else {
      let children = (node.shadowRoot || node).childNodes;
      if (node.localName === "slot" && typeof node.assignedNodes === "function") {
        const assigned = node.assignedNodes();
        if (assigned.length) children = assigned;
      }
      text = Array.from(children, content).join("");
    }
    return style.display === "inline" || style.display === "contents" ? text : " " + text + " ";
  }
  return clean(content(element)) || clean(element.title);
}

function nameOf(element, contentWithShadow, role) {
  if (contentWithShadow?.has(element) && namesFromContent.has(role) &&
      !hasExplicitName(element) && !element.hasAttribute("aria-owns")) return renderedContentName(element);
  const name = clean(computeAccessibleName(element));
  if (name) return name;
  // Chromium commonly exposes the placeholder as a last-resort textbox name.
  if (element.matches("textarea,input")) return clean(element.placeholder);
  return "";
}

function scopeName(element) {
  const name = nameOf(element);
  if (name) return name;
  for (const child of scopeChildren(element)) {
    for (const heading of child.localName === "header" ? scopeChildren(child) : [child]) {
      if (heading.matches("h1,h2,h3,h4,h5,h6,[role=heading]") && visible(heading, new Set(), new Map())) {
        return clean(heading.innerText ?? heading.textContent);
      }
    }
  }
  return "";
}

function roleState(element, role, includeText, inheritedDisabled) {
  const view = element.ownerDocument.defaultView;
  const state = {};
  if (inheritedDisabled || isUnavailable(element)) state.disabled = true;
  for (const key of ["expanded", "checked", "pressed", "selected"]) {
    const value = element.getAttribute(`aria-${key}`);
    if (value === "true" || value === "false") state[key] = value === "true";
    else if (value === "mixed") state[key] = value;
  }
  if (element instanceof view.HTMLInputElement) {
    if (element.type === "checkbox" || element.type === "radio") {
      state.checked = element.indeterminate ? "mixed" : element.checked;
    } else if (["textbox", "searchbox", "combobox", "spinbutton", "slider"].includes(role) && element.type !== "password") {
      state.value = element.value;
    }
  }
  if (element instanceof view.HTMLTextAreaElement) state.value = element.value;
  if (element instanceof view.HTMLSelectElement) {
    state.value = element.multiple
      ? [...element.selectedOptions].slice(0, 30).map(option => clean(option.label).slice(0, 500))
      : clean(element.selectedOptions[0]?.label);
  }
  if (element instanceof view.HTMLOptionElement) state.selected = element.selected;
  if (element.localName === "summary" && element.parentElement?.localName === "details") {
    state.expanded = element.parentElement.open;
  }
  if (element.isContentEditable && role === "textbox") state.value = clean(element.innerText);
  if (readable.has(role) || (includeText && containers.has(role))) {
    state.text = clean(element.innerText ?? element.textContent);
  }
  return state;
}

function isUnavailable(element) {
  return element.matches(":disabled") || !!composedClosest(element, '[aria-disabled="true"]') ||
    (element instanceof element.ownerDocument.defaultView.HTMLOptionElement && !!element.closest("select:disabled,optgroup:disabled"));
}

function composedParent(element) {
  return element.assignedSlot || element.parentElement || element.getRootNode().host || null;
}

function composedClosest(element, selector) {
  for (let node = element; node; node = composedParent(node)) {
    if (node.matches(selector)) return node;
  }
  return null;
}

// Visit the rendered children once, including assigned slot contents in their
// visible position. Browsers expose no shadowRoot for a closed component.
function composedChildren(element) {
  if (element.shadowRoot) return element.shadowRoot.children;
  if (element.localName === "slot" && typeof element.assignedNodes === "function") {
    const assigned = element.assignedNodes();
    if (assigned.length) return assigned.filter(node => node.nodeType === Node.ELEMENT_NODE);
  }
  return element.children;
}

function* scopeChildren(element) {
  for (const child of composedChildren(element)) {
    if (child.localName === "slot") yield* scopeChildren(child);
    else yield child;
  }
}

function composedCandidates(doc, selector, command) {
  const elements = [];
  const modals = new Set();
  const contentWithShadow = new Set();
  const stack = doc.documentElement ? [doc.documentElement] : [];
  let visited = 0;
  while (stack.length) {
    const element = stack.pop();
    if (element.matches(selector)) elements.push(element);
    if (element.localName === "dialog" && element.matches(":modal")) modals.add(element);
    if (element.shadowRoot) {
      for (let owner = element; owner && !contentWithShadow.has(owner); owner = composedParent(owner)) {
        contentWithShadow.add(owner);
      }
    }
    const children = composedChildren(element);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    if (command && ++visited % 256 === 0) checkDeadline(command);
  }
  // The browser moves focus into the topmost modal. The activeElement of a
  // document can be its host, so follow focus through open roots as well.
  if (modals.size > 1) {
    let active = doc.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    const current = composedClosest(active, "dialog:modal");
    if (current) return {elements, modals: new Set([current]), contentWithShadow};
  }
  return {elements, modals, contentWithShadow};
}

function visible(element, modals, excluded) {
  const style = element.ownerDocument.defaultView.getComputedStyle(element);
  // Chromium returns an empty resolved display for unassigned light children
  // of closed roots. Native options and rendered display:contents retain a display.
  if (!style.display || style.visibility === "hidden") return false;
  let insideModal = modals.size === 0;
  let child = null;
  for (let node = element; node; node = composedParent(node)) {
    if (!excluded.has(node)) excluded.set(node, node.hasAttribute("inert") || isSubtreeInaccessible(node));
    if (excluded.get(node)) return false;
    if (node.localName === "details" && !node.open && child && child !== node.querySelector(":scope > summary")) return false;
    if (modals.has(node)) insideModal = true;
    child = node;
  }
  return insideModal;
}

function ancestorRegions(element, cache) {
  const ancestors = [];
  for (let owner = composedParent(element); owner; owner = composedParent(owner)) {
    if (!cache.has(owner)) {
      const role = roleOf(owner) || (owner.localName === "form" ? "form" : null);
      cache.set(owner, containers.has(role) ? {role, name:scopeName(owner)} : null);
    }
    const region = cache.get(owner);
    if (region) ancestors.push(region);
  }
  return ancestors;
}

function scopeNames(regions, outerScopes = []) {
  return [...new Set([...regions.map(region => region.name).filter(Boolean), ...outerScopes])];
}

const explicitRow = "tr:not([role]),li:not([role]),[role=row],[role=listitem]";
const labelParts = "span,p,b,strong,i,em,small,abbr,time,code,label,td,th,br";

function* rowChildren(element) {
  const assigned = typeof element.assignedNodes === "function" ? element.assignedNodes() : [];
  const children = assigned.length ? assigned : (element.shadowRoot || element).childNodes;
  for (const child of children) {
    if (child.localName === "slot" && typeof child.assignedNodes === "function") yield* rowChildren(child);
    else yield child;
  }
}

// Only standalone, noninteractive text may identify a row. A label nested in
// another card or another control is not evidence about this button.
function rowLabel(node, modals, excluded) {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
  if (node.nodeType !== Node.ELEMENT_NODE || !visible(node, modals, excluded)) return "";
  if (node.matches("script,style,template") || node.ownerDocument.defaultView.getComputedStyle(node).opacity === "0") return "";
  if (!node.matches(labelParts + ",[role=cell],[role=gridcell],[role=rowheader]") ||
      (node.hasAttribute("role") && !node.matches("[role=cell],[role=gridcell],[role=rowheader],[role=none],[role=presentation]")) ||
      node.matches("label[for],[tabindex],[contenteditable]:not([contenteditable=false]),[onclick]")) return null;
  if (node.localName === "br") return " ";
  let text = "";
  for (const child of rowChildren(node)) {
    const part = rowLabel(child, modals, excluded);
    if (part === null) return null;
    text += part;
  }
  return text;
}

function rowParent(element) {
  let parent = composedParent(element);
  while (parent?.localName === "slot") parent = composedParent(parent);
  return parent;
}

function rowLabels(element, modals, excluded) {
  const parent = rowParent(element);
  if (!parent) return [];
  for (let owner = element; owner; owner = composedParent(owner)) {
    const style = owner.ownerDocument.defaultView.getComputedStyle(owner);
    if (style.opacity === "0" || style.visibility === "collapse") return [];
  }
  // Crossing an arbitrary card to reach a surrounding table/list row can
  // associate a button with the neighboring item's label. Only cross a cell.
  const rowOwner = parent.matches("td,th,[role=cell],[role=gridcell],[role=rowheader]") ? rowParent(parent) : parent;
  const structured = rowOwner?.matches(explicitRow) ? rowOwner : null;
  const paired = parent?.matches("div:not([role]),div[role=none],div[role=presentation]");
  // In an ordinary div the button and label must be direct rendered siblings.
  // In an explicit row a button can also be inside an action cell.
  for (const row of new Set([paired ? parent : null, structured])) {
    if (!row) continue;
    const labels = [];
    let valid = true;
    for (const child of rowChildren(row)) {
      if (child.nodeType === Node.ELEMENT_NODE && child === element) continue;
      if (child.nodeType === Node.ELEMENT_NODE && !visible(child, modals, excluded)) continue;
      if (child.nodeType === Node.ELEMENT_NODE && controls.has(roleOf(child))) continue;
      const part = rowLabel(child, modals, excluded);
      if (part === null) {
        if (row !== structured) valid = false;
        continue;
      }
      const label = clean(part);
      if (label && [...label].length <= 500) labels.push(label);
      else if (label && row !== structured) valid = false;
    }
    if (valid && labels.length && (row === structured || labels.length === 1)) return labels;
  }
  return [];
}

globalThis.mouseUseFrames = function mouseUseFrames(doc = document) {
  const {elements, modals} = composedCandidates(doc, "iframe");
  const scopes = new Map();
  const excluded = new Map();
  return elements.filter(element => visible(element, modals, excluded)).map(element => {
    const regions = [{role:"iframe", name:nameOf(element) || clean(element.title)}, ...ancestorRegions(element, scopes)];
    return {element, scopes:scopeNames(regions), regions, disabled:isUnavailable(element)};
  });
};

function discover(command, doc, outerScopes, outerRegions) {
  const scopes = new Map();
  const excluded = new Map();
  const {elements, modals, contentWithShadow} = composedCandidates(doc, candidates, command);
  const selection = [];
  const scope = command.scope === undefined ? undefined : clean(command.scope);
  const rowText = command.rowText === undefined ? undefined : clean(command.rowText);
  if (rowText !== undefined && (!rowText || [...rowText].length > 500))
    fail("BAD_TARGET", "Supply 1–500 characters of visible row text");
  const scopeRole = command.scopeRole;
  let truncated = false;
  for (const element of elements) {
    const role = roleOf(element);
    if (!controls.has(role) && !containers.has(role) && !readable.has(role)) continue;
    if (command.role !== undefined && role !== command.role) continue;
    if (!visible(element, modals, excluded)) continue;
    const name = nameOf(element, contentWithShadow, role);
    if (command.name !== undefined && name !== clean(command.name)) continue;
    const regions = ancestorRegions(element, scopes).concat(outerRegions);
    const names = scopeNames(regions, outerScopes);
    if (scope !== undefined && !names.includes(scope)) continue;
    if (scopeRole !== undefined && !regions.some(region =>
      region.role === scopeRole && (scope === undefined || region.name === scope))) continue;
    let rowHint;
    if (rowText !== undefined || (role === "button" && !name)) {
      const labels = controls.has(role) ? rowLabels(element, modals, excluded) : [];
      if (rowText !== undefined && !labels.includes(rowText)) continue;
      rowHint = rowText ?? (labels.length === 1 ? labels[0] : undefined);
    }
    if (command.op === "snapshot" && selection.length >= snapshotLimit) {
      truncated = true;
      break;
    }
    const description = {role, name};
    if (rowHint !== undefined) description.rowText = rowHint;
    if (names.length) {
      description.scope = names[0];
      if (names.length > 1) description.scopes = names;
    }
    if (regions.length) description.scopeRoles = [...new Set(regions.map(region => region.role))];
    selection.push({element, description});
  }
  return {selection, truncated};
}

function describe(match, state) {
  const result = {...match.description, ...state};
  if (typeof result.value === "string") result.value = result.value.slice(0, 500);
  if (typeof result.text === "string") result.text = result.text.slice(0, 500);
  return result;
}

function chooseOption(select, option) {
  if (isUnavailable(option)) fail("DISABLED", "The option is disabled");
  if (option.selected) return;
  option.selected = true;
  select.dispatchEvent(new Event("input", {bubbles: true, composed: true}));
  select.dispatchEvent(new Event("change", {bubbles: true}));
}

function click(element, role) {
  if (!controls.has(role) || typeof element.click !== "function") fail("UNSUPPORTED", "Choose a clickable control");
  if (element instanceof element.ownerDocument.defaultView.HTMLOptionElement) {
    const select = element.closest("select");
    if (!select) fail("UNSUPPORTED", "The option does not belong to a select");
    chooseOption(select, element);
    return;
  }
  // A click on a label forwards to its control. Clicking a child of a submit
  // button also runs the button's native activation behavior.
  const owner = composedClosest(element, "label,button,input");
  const control = owner?.localName === "label" ? owner.control : owner;
  if (control?.localName === "input" && ["file", "color"].includes(control.type))
    fail("NATIVE_PICKER", "This control opens a browser or system picker");
  const link = composedClosest(element, "a[href],area[href]");
  const submit = control?.form && ["submit", "image"].includes(control.type);
  if (link || submit) {
    const baseTarget = element.ownerDocument.querySelector("base[target]")?.target;
    const targets = [];
    if (link) targets.push(link.getAttribute("target"));
    if (submit) targets.push(control.getAttribute("formtarget") ?? control.form.getAttribute("target"));
    for (const value of targets) {
      // Chromium falls back to the base target for an explicitly empty target.
      const target = (value || baseTarget || "").toLowerCase();
      if (target && !["_self", "_parent", "_top"].includes(target)) fail("NEW_TAB", "This control targets another browsing context");
    }
  }
  element.click();
}

function fill(element, value) {
  const view = element.ownerDocument.defaultView;
  if (element.readOnly || element.getAttribute("aria-readonly") === "true") fail("READ_ONLY", "The control is read-only");
  if (element instanceof view.HTMLInputElement || element instanceof view.HTMLTextAreaElement) {
    if (element instanceof view.HTMLInputElement && !["text", "email", "search", "url", "tel", "password", "number"].includes(element.type)) {
      fail("UNSUPPORTED", "This input type cannot be filled");
    }
    const prototype = element instanceof view.HTMLInputElement ? view.HTMLInputElement.prototype : view.HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, value);
  } else if (element.isContentEditable) {
    element.textContent = value;
  } else {
    fail("UNSUPPORTED", "This control cannot be filled");
  }
  element.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true, inputType: "insertReplacementText"}));
  element.dispatchEvent(new Event("change", {bubbles: true}));
}

function focusControl(element) {
  if (typeof element.focus !== "function") fail("UNSUPPORTED", "This control does not support focus");
  element.focus({preventScroll: true});
  // Verify the DOM focus chain without activating the tab or requiring OS window focus.
  for (let target = element; target;) {
    const root = target.getRootNode();
    if (!target.isConnected || root.activeElement !== target || !element.ownerDocument.defaultView) {
      fail("FOCUS_NOT_CONFIRMED", "The requested control did not retain focus");
    }
    target = root.host || root.defaultView?.frameElement;
  }
  if (element.shadowRoot?.activeElement) fail("FOCUS_NOT_CONFIRMED", "Focus moved to a child control");
}

globalThis.mouseUseDom = function mouseUseDom(command, doc = document, outerScopes = [], inheritedDisabled = false, outerRegions = []) {
  if (command.origin !== undefined && command.origin !== doc.defaultView.origin) fail("ORIGIN_CHANGED", "The tab changed sites");
  if (!["snapshot", "click", "focus", "fill", "read", "probe", "select"].includes(command.op)) fail("BAD_COMMAND", "Unknown operation");
  if (command.op !== "snapshot" && !command.role && !clean(command.name)) fail("BAD_TARGET", "Supply an observed role or name");
  const {selection, truncated} = discover(command, doc, outerScopes, outerRegions);
  if (command.op === "snapshot") return {elements: selection.map(match =>
    describe(match, roleState(match.element, match.description.role, false, inheritedDisabled))), truncated};
  if (!selection.length) {
    if (command.op === "probe") return {matched: false};
    fail("NOT_FOUND", "No visible matching control was found");
  }
  if (selection.length > 1) fail("AMBIGUOUS", JSON.stringify(selection.slice(0, 6).map(match => match.description)));
  const match = selection[0];
  const {element, description: {role}} = match;
  if (command.op === "read" || command.op === "probe") {
    const state = roleState(element, role, true, inheritedDisabled);
    if (command.op === "read") return describe(match, state);
    if (command.text !== undefined && state.text !== clean(command.text)) return {matched: false};
    if (command.value !== undefined && state.value !== command.value) return {matched: false};
    return {matched: true, observed: describe(match, state)};
  }
  if (inheritedDisabled || isUnavailable(element)) fail("DISABLED", "The matching control is disabled");
  checkDeadline(command);
  if (command.op === "focus") {
    focusControl(element);
    return {...describe(match, roleState(element, role, false, inheritedDisabled)), focused: true};
  }
  if (command.op === "click") click(element, role);
  else {
    if (typeof command.value !== "string") fail("BAD_VALUE", "Supply a string value");
    if (command.op === "fill") fill(element, command.value);
    else {
      if (!(element instanceof doc.defaultView.HTMLSelectElement)) fail("UNSUPPORTED", "For a custom list, click its control and then its named option");
      const matches = [...element.options].filter(option => !isInaccessible(option) && clean(option.label) === clean(command.value));
      if (!matches.length) fail("OPTION_NOT_FOUND", "No option has that visible label");
      if (matches.length > 1) fail("AMBIGUOUS", "Multiple options have that label");
      checkDeadline(command);
      chooseOption(element, matches[0]);
    }
  }
  if (!element.isConnected || !doc.defaultView || doc.defaultView.document !== doc) return {...match.description, detached: true};
  return describe(match, roleState(element, role, false, inheritedDisabled));
};

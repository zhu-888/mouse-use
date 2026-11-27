/* dom-accessibility-api 0.7.1
MIT License

Copyright (c) 2020 Sebastian Silbermann

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
(() => {
  // node_modules/dom-accessibility-api/dist/polyfills/array.from.mjs
  var toStr = Object.prototype.toString;
  function isCallable(fn) {
    return typeof fn === "function" || toStr.call(fn) === "[object Function]";
  }
  function toInteger(value) {
    var number = Number(value);
    if (isNaN(number)) {
      return 0;
    }
    if (number === 0 || !isFinite(number)) {
      return number;
    }
    return (number > 0 ? 1 : -1) * Math.floor(Math.abs(number));
  }
  var maxSafeInteger = Math.pow(2, 53) - 1;
  function toLength(value) {
    var len = toInteger(value);
    return Math.min(Math.max(len, 0), maxSafeInteger);
  }
  function arrayFrom(arrayLike, mapFn) {
    var C = Array;
    var items = Object(arrayLike);
    if (arrayLike == null) {
      throw new TypeError("Array.from requires an array-like object - not null or undefined");
    }
    if (typeof mapFn !== "undefined") {
      if (!isCallable(mapFn)) {
        throw new TypeError("Array.from: when provided, the second argument must be a function");
      }
    }
    var len = toLength(items.length);
    var A = isCallable(C) ? Object(new C(len)) : new Array(len);
    var k = 0;
    var kValue;
    while (k < len) {
      kValue = items[k];
      if (mapFn) {
        A[k] = mapFn(kValue, k);
      } else {
        A[k] = kValue;
      }
      k += 1;
    }
    A.length = len;
    return A;
  }

  // node_modules/dom-accessibility-api/dist/polyfills/SetLike.mjs
  function _typeof(o) {
    "@babel/helpers - typeof";
    return _typeof = "function" == typeof Symbol && "symbol" == typeof Symbol.iterator ? function(o2) {
      return typeof o2;
    } : function(o2) {
      return o2 && "function" == typeof Symbol && o2.constructor === Symbol && o2 !== Symbol.prototype ? "symbol" : typeof o2;
    }, _typeof(o);
  }
  function _classCallCheck(instance, Constructor) {
    if (!(instance instanceof Constructor)) {
      throw new TypeError("Cannot call a class as a function");
    }
  }
  function _defineProperties(target, props) {
    for (var i = 0; i < props.length; i++) {
      var descriptor = props[i];
      descriptor.enumerable = descriptor.enumerable || false;
      descriptor.configurable = true;
      if ("value" in descriptor) descriptor.writable = true;
      Object.defineProperty(target, _toPropertyKey(descriptor.key), descriptor);
    }
  }
  function _createClass(Constructor, protoProps, staticProps) {
    if (protoProps) _defineProperties(Constructor.prototype, protoProps);
    if (staticProps) _defineProperties(Constructor, staticProps);
    Object.defineProperty(Constructor, "prototype", { writable: false });
    return Constructor;
  }
  function _defineProperty(obj, key, value) {
    key = _toPropertyKey(key);
    if (key in obj) {
      Object.defineProperty(obj, key, { value, enumerable: true, configurable: true, writable: true });
    } else {
      obj[key] = value;
    }
    return obj;
  }
  function _toPropertyKey(t) {
    var i = _toPrimitive(t, "string");
    return "symbol" == _typeof(i) ? i : i + "";
  }
  function _toPrimitive(t, r) {
    if ("object" != _typeof(t) || !t) return t;
    var e = t[Symbol.toPrimitive];
    if (void 0 !== e) {
      var i = e.call(t, r || "default");
      if ("object" != _typeof(i)) return i;
      throw new TypeError("@@toPrimitive must return a primitive value.");
    }
    return ("string" === r ? String : Number)(t);
  }
  var SetLike = /* @__PURE__ */ (function() {
    function SetLike2() {
      var items = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : [];
      _classCallCheck(this, SetLike2);
      _defineProperty(this, "items", void 0);
      this.items = items;
    }
    return _createClass(SetLike2, [{
      key: "add",
      value: function add(value) {
        if (this.has(value) === false) {
          this.items.push(value);
        }
        return this;
      }
    }, {
      key: "clear",
      value: function clear() {
        this.items = [];
      }
    }, {
      key: "delete",
      value: function _delete(value) {
        var previousLength = this.items.length;
        this.items = this.items.filter(function(item) {
          return item !== value;
        });
        return previousLength !== this.items.length;
      }
    }, {
      key: "forEach",
      value: function forEach(callbackfn) {
        var _this = this;
        this.items.forEach(function(item) {
          callbackfn(item, item, _this);
        });
      }
    }, {
      key: "has",
      value: function has(value) {
        return this.items.indexOf(value) !== -1;
      }
    }, {
      key: "size",
      get: function get() {
        return this.items.length;
      }
    }]);
  })();
  var SetLike_default = typeof Set === "undefined" ? Set : SetLike;

  // node_modules/dom-accessibility-api/dist/getRole.mjs
  function getLocalName(element) {
    var _element$localName;
    return (
      // eslint-disable-next-line no-restricted-properties -- actual guard for environments without localName
      (_element$localName = element.localName) !== null && _element$localName !== void 0 ? _element$localName : (
        // eslint-disable-next-line no-restricted-properties -- required for the fallback
        element.tagName.toLowerCase()
      )
    );
  }
  var localNameToRoleMappings = {
    article: "article",
    aside: "complementary",
    button: "button",
    datalist: "listbox",
    dd: "definition",
    details: "group",
    dialog: "dialog",
    dt: "term",
    fieldset: "group",
    figure: "figure",
    // WARNING: Only with an accessible name
    form: "form",
    footer: "contentinfo",
    h1: "heading",
    h2: "heading",
    h3: "heading",
    h4: "heading",
    h5: "heading",
    h6: "heading",
    header: "banner",
    hr: "separator",
    html: "document",
    legend: "legend",
    li: "listitem",
    math: "math",
    main: "main",
    menu: "list",
    nav: "navigation",
    ol: "list",
    optgroup: "group",
    // WARNING: Only in certain context
    option: "option",
    output: "status",
    progress: "progressbar",
    // WARNING: Only with an accessible name
    section: "region",
    summary: "button",
    table: "table",
    tbody: "rowgroup",
    textarea: "textbox",
    tfoot: "rowgroup",
    // WARNING: Only in certain context
    td: "cell",
    th: "columnheader",
    thead: "rowgroup",
    tr: "row",
    ul: "list"
  };
  var prohibitedAttributes = {
    caption: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"]),
    code: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"]),
    deletion: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"]),
    emphasis: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"]),
    generic: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby", "aria-roledescription"]),
    insertion: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"]),
    none: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"]),
    paragraph: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"]),
    presentation: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"]),
    strong: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"]),
    subscript: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"]),
    superscript: /* @__PURE__ */ new Set(["aria-label", "aria-labelledby"])
  };
  function hasGlobalAriaAttributes(element, role) {
    return [
      "aria-atomic",
      "aria-busy",
      "aria-controls",
      "aria-current",
      "aria-description",
      "aria-describedby",
      "aria-details",
      // "disabled",
      "aria-dropeffect",
      // "errormessage",
      "aria-flowto",
      "aria-grabbed",
      // "haspopup",
      "aria-hidden",
      // "invalid",
      "aria-keyshortcuts",
      "aria-label",
      "aria-labelledby",
      "aria-live",
      "aria-owns",
      "aria-relevant",
      "aria-roledescription"
    ].some(function(attributeName) {
      var _prohibitedAttributes;
      return element.hasAttribute(attributeName) && !((_prohibitedAttributes = prohibitedAttributes[role]) !== null && _prohibitedAttributes !== void 0 && _prohibitedAttributes.has(attributeName));
    });
  }
  function ignorePresentationalRole(element, implicitRole) {
    return hasGlobalAriaAttributes(element, implicitRole);
  }
  function getRole(element) {
    var explicitRole = getExplicitRole(element);
    if (explicitRole === null || presentationRoles.indexOf(explicitRole) !== -1) {
      var implicitRole = getImplicitRole(element);
      if (presentationRoles.indexOf(explicitRole || "") === -1 || ignorePresentationalRole(element, implicitRole || "")) {
        return implicitRole;
      }
    }
    return explicitRole;
  }
  function getImplicitRole(element) {
    var mappedByTag = localNameToRoleMappings[getLocalName(element)];
    if (mappedByTag !== void 0) {
      return mappedByTag;
    }
    switch (getLocalName(element)) {
      case "a":
      case "area":
      case "link":
        if (element.hasAttribute("href")) {
          return "link";
        }
        break;
      case "img":
        if (element.getAttribute("alt") === "" && !ignorePresentationalRole(element, "img")) {
          return "presentation";
        }
        return "img";
      case "input": {
        var _ref = element, type = _ref.type;
        switch (type) {
          case "button":
          case "image":
          case "reset":
          case "submit":
            return "button";
          case "checkbox":
          case "radio":
            return type;
          case "range":
            return "slider";
          case "email":
          case "tel":
          case "text":
          case "url":
            if (element.hasAttribute("list")) {
              return "combobox";
            }
            return "textbox";
          case "search":
            if (element.hasAttribute("list")) {
              return "combobox";
            }
            return "searchbox";
          case "number":
            return "spinbutton";
          default:
            return null;
        }
      }
      case "select":
        if (element.hasAttribute("multiple") || element.size > 1) {
          return "listbox";
        }
        return "combobox";
    }
    return null;
  }
  function getExplicitRole(element) {
    var role = element.getAttribute("role");
    if (role !== null) {
      var explicitRole = role.trim().split(" ")[0];
      if (explicitRole.length > 0) {
        return explicitRole;
      }
    }
    return null;
  }

  // node_modules/dom-accessibility-api/dist/util.mjs
  var presentationRoles = ["presentation", "none"];
  function isElement(node) {
    return node !== null && node.nodeType === node.ELEMENT_NODE;
  }
  function isHTMLTableCaptionElement(node) {
    return isElement(node) && getLocalName(node) === "caption";
  }
  function isHTMLInputElement(node) {
    return isElement(node) && getLocalName(node) === "input";
  }
  function isHTMLOptGroupElement(node) {
    return isElement(node) && getLocalName(node) === "optgroup";
  }
  function isHTMLSelectElement(node) {
    return isElement(node) && getLocalName(node) === "select";
  }
  function isHTMLTableElement(node) {
    return isElement(node) && getLocalName(node) === "table";
  }
  function isHTMLTextAreaElement(node) {
    return isElement(node) && getLocalName(node) === "textarea";
  }
  function safeWindow(node) {
    var _ref = node.ownerDocument === null ? node : node.ownerDocument, defaultView = _ref.defaultView;
    if (defaultView === null) {
      throw new TypeError("no window available");
    }
    return defaultView;
  }
  function isHTMLFieldSetElement(node) {
    return isElement(node) && getLocalName(node) === "fieldset";
  }
  function isHTMLLegendElement(node) {
    return isElement(node) && getLocalName(node) === "legend";
  }
  function isHTMLSlotElement(node) {
    return isElement(node) && getLocalName(node) === "slot";
  }
  function isSVGElement(node) {
    return isElement(node) && node.ownerSVGElement !== void 0;
  }
  function isSVGSVGElement(node) {
    return isElement(node) && getLocalName(node) === "svg";
  }
  function isSVGTitleElement(node) {
    return isSVGElement(node) && getLocalName(node) === "title";
  }
  function queryIdRefs(node, attributeName) {
    if (isElement(node) && node.hasAttribute(attributeName)) {
      var ids = node.getAttribute(attributeName).split(" ");
      var root = node.getRootNode ? node.getRootNode() : node.ownerDocument;
      return ids.map(function(id) {
        return root.getElementById(id);
      }).filter(
        function(element) {
          return element !== null;
        }
        // TODO: why does this not narrow?
      );
    }
    return [];
  }
  function hasAnyConcreteRoles(node, roles) {
    if (isElement(node)) {
      return roles.indexOf(getRole(node)) !== -1;
    }
    return false;
  }

  // node_modules/dom-accessibility-api/dist/accessible-name-and-description.mjs
  function asFlatString(s) {
    return s.trim().replace(/\s\s+/g, " ");
  }
  function isHidden(node, getComputedStyleImplementation) {
    if (!isElement(node)) {
      return false;
    }
    if (node.hasAttribute("hidden") || node.getAttribute("aria-hidden") === "true") {
      return true;
    }
    var style = getComputedStyleImplementation(node);
    return style.getPropertyValue("display") === "none" || style.getPropertyValue("visibility") === "hidden";
  }
  function isControl(node) {
    return hasAnyConcreteRoles(node, ["button", "combobox", "listbox", "textbox"]) || hasAbstractRole(node, "range");
  }
  function hasAbstractRole(node, role) {
    if (!isElement(node)) {
      return false;
    }
    switch (role) {
      case "range":
        return hasAnyConcreteRoles(node, ["meter", "progressbar", "scrollbar", "slider", "spinbutton"]);
      default:
        throw new TypeError("No knowledge about abstract role '".concat(role, "'. This is likely a bug :("));
    }
  }
  function querySelectorAllSubtree(element, selectors) {
    var elements = arrayFrom(element.querySelectorAll(selectors));
    queryIdRefs(element, "aria-owns").forEach(function(root) {
      elements.push.apply(elements, arrayFrom(root.querySelectorAll(selectors)));
    });
    return elements;
  }
  function querySelectedOptions(listbox) {
    if (isHTMLSelectElement(listbox)) {
      return listbox.selectedOptions || querySelectorAllSubtree(listbox, "[selected]");
    }
    return querySelectorAllSubtree(listbox, '[aria-selected="true"]');
  }
  function isMarkedPresentational(node) {
    return hasAnyConcreteRoles(node, presentationRoles);
  }
  function isNativeHostLanguageTextAlternativeElement(node) {
    return isHTMLTableCaptionElement(node);
  }
  function allowsNameFromContent(node) {
    return hasAnyConcreteRoles(node, ["button", "cell", "checkbox", "columnheader", "gridcell", "heading", "label", "legend", "link", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "radio", "row", "rowheader", "switch", "tab", "tooltip", "treeitem"]);
  }
  function isDescendantOfNativeHostLanguageTextAlternativeElement(node) {
    return false;
  }
  function getValueOfTextbox(element) {
    if (isHTMLInputElement(element) || isHTMLTextAreaElement(element)) {
      return element.value;
    }
    return element.textContent || "";
  }
  function getTextualContent(declaration) {
    var content = declaration.getPropertyValue("content");
    if (/^["'].*["']$/.test(content)) {
      return content.slice(1, -1);
    }
    return "";
  }
  function isLabelableElement(element) {
    var localName = getLocalName(element);
    return localName === "button" || localName === "input" && element.getAttribute("type") !== "hidden" || localName === "meter" || localName === "output" || localName === "progress" || localName === "select" || localName === "textarea";
  }
  function findLabelableElement(element) {
    if (isLabelableElement(element)) {
      return element;
    }
    var labelableElement = null;
    element.childNodes.forEach(function(childNode) {
      if (labelableElement === null && isElement(childNode)) {
        var descendantLabelableElement = findLabelableElement(childNode);
        if (descendantLabelableElement !== null) {
          labelableElement = descendantLabelableElement;
        }
      }
    });
    return labelableElement;
  }
  function getControlOfLabel(label) {
    if (label.control !== void 0) {
      return label.control;
    }
    var htmlFor = label.getAttribute("for");
    if (htmlFor !== null) {
      return label.ownerDocument.getElementById(htmlFor);
    }
    return findLabelableElement(label);
  }
  function getLabels(element) {
    var labelsProperty = element.labels;
    if (labelsProperty === null) {
      return labelsProperty;
    }
    if (labelsProperty !== void 0) {
      return arrayFrom(labelsProperty);
    }
    if (!isLabelableElement(element)) {
      return null;
    }
    var document2 = element.ownerDocument;
    return arrayFrom(document2.querySelectorAll("label")).filter(function(label) {
      return getControlOfLabel(label) === element;
    });
  }
  function getSlotContents(slot) {
    var assignedNodes = slot.assignedNodes();
    if (assignedNodes.length === 0) {
      return arrayFrom(slot.childNodes);
    }
    return assignedNodes;
  }
  function computeTextAlternative(root) {
    var options = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
    var consultedNodes = new SetLike_default();
    var computedStyles = typeof Map === "undefined" ? void 0 : /* @__PURE__ */ new Map();
    var window = safeWindow(root);
    var _options$compute = options.compute, compute = _options$compute === void 0 ? "name" : _options$compute, _options$computedStyl = options.computedStyleSupportsPseudoElements, computedStyleSupportsPseudoElements = _options$computedStyl === void 0 ? options.getComputedStyle !== void 0 : _options$computedStyl, _options$getComputedS = options.getComputedStyle, uncachedGetComputedStyle = _options$getComputedS === void 0 ? window.getComputedStyle.bind(window) : _options$getComputedS, _options$hidden = options.hidden, hidden = _options$hidden === void 0 ? false : _options$hidden;
    var getComputedStyle = function getComputedStyle2(el, pseudoElement) {
      if (pseudoElement !== void 0) {
        throw new Error("use uncachedGetComputedStyle directly for pseudo elements");
      }
      if (computedStyles === void 0) {
        return uncachedGetComputedStyle(el);
      }
      var cachedStyles = computedStyles.get(el);
      if (cachedStyles) {
        return cachedStyles;
      }
      var style = uncachedGetComputedStyle(el, pseudoElement);
      computedStyles.set(el, style);
      return style;
    };
    function computeMiscTextAlternative(node, context) {
      var accumulatedText = "";
      if (isElement(node) && computedStyleSupportsPseudoElements) {
        var pseudoBefore = uncachedGetComputedStyle(node, "::before");
        var beforeContent = getTextualContent(pseudoBefore);
        accumulatedText = "".concat(beforeContent, " ").concat(accumulatedText);
      }
      var childNodes = isHTMLSlotElement(node) ? getSlotContents(node) : arrayFrom(node.childNodes).concat(queryIdRefs(node, "aria-owns"));
      childNodes.forEach(function(child) {
        var result = computeTextAlternative2(child, {
          isEmbeddedInLabel: context.isEmbeddedInLabel,
          isReferenced: false,
          recursion: true
        });
        var display = isElement(child) ? getComputedStyle(child).getPropertyValue("display") : "inline";
        var separator = display !== "inline" ? " " : "";
        accumulatedText += "".concat(separator).concat(result).concat(separator);
      });
      if (isElement(node) && computedStyleSupportsPseudoElements) {
        var pseudoAfter = uncachedGetComputedStyle(node, "::after");
        var afterContent = getTextualContent(pseudoAfter);
        accumulatedText = "".concat(accumulatedText, " ").concat(afterContent);
      }
      return accumulatedText.trim();
    }
    function useAttribute(element, attributeName) {
      var attribute = element.getAttributeNode(attributeName);
      if (attribute !== null && !consultedNodes.has(attribute) && attribute.value.trim() !== "") {
        consultedNodes.add(attribute);
        return attribute.value;
      }
      return null;
    }
    function computeTooltipAttributeValue(node) {
      if (!isElement(node)) {
        return null;
      }
      return useAttribute(node, "title");
    }
    function computeElementTextAlternative(node) {
      if (!isElement(node)) {
        return null;
      }
      if (isHTMLFieldSetElement(node)) {
        consultedNodes.add(node);
        var children = arrayFrom(node.childNodes);
        for (var i = 0; i < children.length; i += 1) {
          var child = children[i];
          if (isHTMLLegendElement(child)) {
            return computeTextAlternative2(child, {
              isEmbeddedInLabel: false,
              isReferenced: false,
              recursion: false
            });
          }
        }
      } else if (isHTMLTableElement(node)) {
        consultedNodes.add(node);
        var _children = arrayFrom(node.childNodes);
        for (var _i = 0; _i < _children.length; _i += 1) {
          var _child = _children[_i];
          if (isHTMLTableCaptionElement(_child)) {
            return computeTextAlternative2(_child, {
              isEmbeddedInLabel: false,
              isReferenced: false,
              recursion: false
            });
          }
        }
      } else if (isSVGSVGElement(node)) {
        consultedNodes.add(node);
        var _children2 = arrayFrom(node.childNodes);
        for (var _i2 = 0; _i2 < _children2.length; _i2 += 1) {
          var _child2 = _children2[_i2];
          if (isSVGTitleElement(_child2)) {
            return _child2.textContent;
          }
        }
        return null;
      } else if (getLocalName(node) === "img" || getLocalName(node) === "area") {
        var nameFromAlt = useAttribute(node, "alt");
        if (nameFromAlt !== null) {
          return nameFromAlt;
        }
      } else if (isHTMLOptGroupElement(node)) {
        var nameFromLabel = useAttribute(node, "label");
        if (nameFromLabel !== null) {
          return nameFromLabel;
        }
      }
      if (isHTMLInputElement(node) && (node.type === "button" || node.type === "submit" || node.type === "reset")) {
        var nameFromValue = useAttribute(node, "value");
        if (nameFromValue !== null) {
          return nameFromValue;
        }
        if (node.type === "submit") {
          return "Submit";
        }
        if (node.type === "reset") {
          return "Reset";
        }
      }
      var labels = getLabels(node);
      if (labels !== null && labels.length !== 0) {
        consultedNodes.add(node);
        return arrayFrom(labels).map(function(element) {
          return computeTextAlternative2(element, {
            isEmbeddedInLabel: true,
            isReferenced: false,
            recursion: true
          });
        }).filter(function(label) {
          return label.length > 0;
        }).join(" ");
      }
      if (isHTMLInputElement(node) && node.type === "image") {
        var _nameFromAlt = useAttribute(node, "alt");
        if (_nameFromAlt !== null) {
          return _nameFromAlt;
        }
        var nameFromTitle = useAttribute(node, "title");
        if (nameFromTitle !== null) {
          return nameFromTitle;
        }
        return "Submit Query";
      }
      if (hasAnyConcreteRoles(node, ["button"])) {
        var nameFromSubTree = computeMiscTextAlternative(node, {
          isEmbeddedInLabel: false,
          isReferenced: false
        });
        if (nameFromSubTree !== "") {
          return nameFromSubTree;
        }
      }
      return null;
    }
    function computeTextAlternative2(current, context) {
      if (consultedNodes.has(current)) {
        return "";
      }
      if (!hidden && isHidden(current, getComputedStyle) && !context.isReferenced) {
        consultedNodes.add(current);
        return "";
      }
      var labelAttributeNode = isElement(current) ? current.getAttributeNode("aria-labelledby") : null;
      var labelElements = labelAttributeNode !== null && !consultedNodes.has(labelAttributeNode) ? queryIdRefs(current, "aria-labelledby") : [];
      if (compute === "name" && !context.isReferenced && labelElements.length > 0) {
        consultedNodes.add(labelAttributeNode);
        return labelElements.map(function(element) {
          return computeTextAlternative2(element, {
            isEmbeddedInLabel: context.isEmbeddedInLabel,
            isReferenced: true,
            // this isn't recursion as specified, otherwise we would skip
            // `aria-label` in
            // <input id="myself" aria-label="foo" aria-labelledby="myself"
            recursion: false
          });
        }).join(" ");
      }
      var skipToStep2E = context.recursion && isControl(current) && compute === "name";
      if (!skipToStep2E) {
        var ariaLabel = (isElement(current) && current.getAttribute("aria-label") || "").trim();
        if (ariaLabel !== "" && compute === "name") {
          consultedNodes.add(current);
          return ariaLabel;
        }
        if (!isMarkedPresentational(current)) {
          var elementTextAlternative = computeElementTextAlternative(current);
          if (elementTextAlternative !== null) {
            consultedNodes.add(current);
            return elementTextAlternative;
          }
        }
      }
      if (hasAnyConcreteRoles(current, ["menu"])) {
        consultedNodes.add(current);
        return "";
      }
      if (skipToStep2E || context.isEmbeddedInLabel || context.isReferenced) {
        if (hasAnyConcreteRoles(current, ["combobox", "listbox"])) {
          consultedNodes.add(current);
          var selectedOptions = querySelectedOptions(current);
          if (selectedOptions.length === 0) {
            return isHTMLInputElement(current) ? current.value : "";
          }
          return arrayFrom(selectedOptions).map(function(selectedOption) {
            return computeTextAlternative2(selectedOption, {
              isEmbeddedInLabel: context.isEmbeddedInLabel,
              isReferenced: false,
              recursion: true
            });
          }).join(" ");
        }
        if (hasAbstractRole(current, "range")) {
          consultedNodes.add(current);
          if (current.hasAttribute("aria-valuetext")) {
            return current.getAttribute("aria-valuetext");
          }
          if (current.hasAttribute("aria-valuenow")) {
            return current.getAttribute("aria-valuenow");
          }
          return current.getAttribute("value") || "";
        }
        if (hasAnyConcreteRoles(current, ["textbox"])) {
          consultedNodes.add(current);
          return getValueOfTextbox(current);
        }
      }
      if (allowsNameFromContent(current) || isElement(current) && context.isReferenced || isNativeHostLanguageTextAlternativeElement(current) || isDescendantOfNativeHostLanguageTextAlternativeElement(current)) {
        var accumulatedText2F = computeMiscTextAlternative(current, {
          isEmbeddedInLabel: context.isEmbeddedInLabel,
          isReferenced: false
        });
        if (accumulatedText2F !== "") {
          consultedNodes.add(current);
          return accumulatedText2F;
        }
      }
      if (current.nodeType === current.TEXT_NODE) {
        consultedNodes.add(current);
        return current.textContent || "";
      }
      if (context.recursion) {
        consultedNodes.add(current);
        return computeMiscTextAlternative(current, {
          isEmbeddedInLabel: context.isEmbeddedInLabel,
          isReferenced: false
        });
      }
      var tooltipAttributeValue = computeTooltipAttributeValue(current);
      if (tooltipAttributeValue !== null) {
        consultedNodes.add(current);
        return tooltipAttributeValue;
      }
      consultedNodes.add(current);
      return "";
    }
    return asFlatString(computeTextAlternative2(root, {
      isEmbeddedInLabel: false,
      // by spec computeAccessibleDescription starts with the referenced elements as roots
      isReferenced: compute === "description",
      recursion: false
    }));
  }

  // node_modules/dom-accessibility-api/dist/accessible-name.mjs
  function prohibitsNaming(node) {
    return hasAnyConcreteRoles(node, ["caption", "code", "deletion", "emphasis", "generic", "insertion", "none", "paragraph", "presentation", "strong", "subscript", "superscript"]);
  }
  function computeAccessibleName(root) {
    var options = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
    if (prohibitsNaming(root)) {
      return "";
    }
    return computeTextAlternative(root, options);
  }

  // node_modules/dom-accessibility-api/dist/is-inaccessible.mjs
  function isInaccessible(element) {
    var _element$ownerDocumen;
    var options = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
    var _options$getComputedS = options.getComputedStyle, getComputedStyle = _options$getComputedS === void 0 ? (_element$ownerDocumen = element.ownerDocument.defaultView) === null || _element$ownerDocumen === void 0 ? void 0 : _element$ownerDocumen.getComputedStyle : _options$getComputedS, _options$isSubtreeIna = options.isSubtreeInaccessible, isSubtreeInaccessibleImpl = _options$isSubtreeIna === void 0 ? isSubtreeInaccessible : _options$isSubtreeIna;
    if (typeof getComputedStyle !== "function") {
      throw new TypeError("Owner document of the element needs to have an associated window.");
    }
    if (getComputedStyle(element).visibility === "hidden") {
      return true;
    }
    var currentElement = element;
    while (currentElement) {
      if (isSubtreeInaccessibleImpl(currentElement, {
        getComputedStyle
      })) {
        return true;
      }
      currentElement = currentElement.parentElement;
    }
    return false;
  }
  function isSubtreeInaccessible(element) {
    var _element$ownerDocumen2;
    var options = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
    var _options$getComputedS2 = options.getComputedStyle, getComputedStyle = _options$getComputedS2 === void 0 ? (_element$ownerDocumen2 = element.ownerDocument.defaultView) === null || _element$ownerDocumen2 === void 0 ? void 0 : _element$ownerDocumen2.getComputedStyle : _options$getComputedS2;
    if (typeof getComputedStyle !== "function") {
      throw new TypeError("Owner document of the element needs to have an associated window.");
    }
    if (element.hidden === true) {
      return true;
    }
    if (element.getAttribute("aria-hidden") === "true") {
      return true;
    }
    if (getComputedStyle(element).display === "none") {
      return true;
    }
    return false;
  }

  // src/dom.js
  var controls = /* @__PURE__ */ new Set([
    "button",
    "checkbox",
    "combobox",
    "link",
    "listbox",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "radio",
    "searchbox",
    "slider",
    "spinbutton",
    "switch",
    "tab",
    "textbox",
    "treeitem"
  ]);
  var containers = /* @__PURE__ */ new Set([
    "alertdialog",
    "article",
    "complementary",
    "dialog",
    "form",
    "group",
    "listbox",
    "main",
    "menu",
    "navigation",
    "radiogroup",
    "region",
    "search",
    "table",
    "tablist",
    "toolbar"
  ]);
  var readable = /* @__PURE__ */ new Set(["alert", "heading", "status"]);
  var namesFromContent = /* @__PURE__ */ new Set([
    "button",
    "checkbox",
    "heading",
    "link",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "radio",
    "switch",
    "tab",
    "treeitem"
  ]);
  var candidates = [
    "[role]",
    "a[href]",
    "button",
    "input:not([type=hidden])",
    "select",
    "textarea",
    "summary",
    "option",
    "[contenteditable]:not([contenteditable=false])",
    "fieldset",
    "form",
    "section",
    "main",
    "dialog",
    "nav",
    "article",
    "aside",
    "table",
    "output",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6"
  ].join(",");
  var snapshotLimit = 150;
  var clean = (value) => String(value ?? "").replace(/\s+/gu, " ").trim();
  var fail = (code, message) => {
    throw new Error(`${code}: ${message}`);
  };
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
    return clean(element.getAttribute("aria-label")) || element.labels?.length || ids && ids.split(" ").some((id) => element.getRootNode().getElementById(id));
  }
  function renderedContentName(element) {
    function content(node) {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches("script,style,template,[inert]")) return "";
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
      if (!style.display || style.display === "none" || style.visibility === "hidden" || node.getAttribute("aria-hidden") === "true") return "";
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
    if (contentWithShadow?.has(element) && namesFromContent.has(role) && !hasExplicitName(element) && !element.hasAttribute("aria-owns")) return renderedContentName(element);
    const name = clean(computeAccessibleName(element));
    if (name) return name;
    if (element.matches("textarea,input")) return clean(element.placeholder);
    return "";
  }
  function scopeName(element) {
    const name = nameOf(element);
    if (name) return name;
    for (const child of scopeChildren(element)) {
      for (const heading of child.localName === "header" ? scopeChildren(child) : [child]) {
        if (heading.matches("h1,h2,h3,h4,h5,h6,[role=heading]") && visible(heading, /* @__PURE__ */ new Set(), /* @__PURE__ */ new Map())) {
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
      state.value = element.multiple ? [...element.selectedOptions].slice(0, 30).map((option) => clean(option.label).slice(0, 500)) : clean(element.selectedOptions[0]?.label);
    }
    if (element instanceof view.HTMLOptionElement) state.selected = element.selected;
    if (element.localName === "summary" && element.parentElement?.localName === "details") {
      state.expanded = element.parentElement.open;
    }
    if (element.isContentEditable && role === "textbox") state.value = clean(element.innerText);
    if (readable.has(role) || includeText && containers.has(role)) {
      state.text = clean(element.innerText ?? element.textContent);
    }
    return state;
  }
  function isUnavailable(element) {
    return element.matches(":disabled") || !!composedClosest(element, '[aria-disabled="true"]') || element instanceof element.ownerDocument.defaultView.HTMLOptionElement && !!element.closest("select:disabled,optgroup:disabled");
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
  function composedChildren(element) {
    if (element.shadowRoot) return element.shadowRoot.children;
    if (element.localName === "slot" && typeof element.assignedNodes === "function") {
      const assigned = element.assignedNodes();
      if (assigned.length) return assigned.filter((node) => node.nodeType === Node.ELEMENT_NODE);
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
    const modals = /* @__PURE__ */ new Set();
    const contentWithShadow = /* @__PURE__ */ new Set();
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
    if (modals.size > 1) {
      let active = doc.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      const current = composedClosest(active, "dialog:modal");
      if (current) return { elements, modals: /* @__PURE__ */ new Set([current]), contentWithShadow };
    }
    return { elements, modals, contentWithShadow };
  }
  function visible(element, modals, excluded) {
    const style = element.ownerDocument.defaultView.getComputedStyle(element);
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
        cache.set(owner, containers.has(role) ? { role, name: scopeName(owner) } : null);
      }
      const region = cache.get(owner);
      if (region) ancestors.push(region);
    }
    return ancestors;
  }
  function scopeNames(regions, outerScopes = []) {
    return [.../* @__PURE__ */ new Set([...regions.map((region) => region.name).filter(Boolean), ...outerScopes])];
  }
  var explicitRow = "tr:not([role]),li:not([role]),[role=row],[role=listitem]";
  var labelParts = "span,p,b,strong,i,em,small,abbr,time,code,label,td,th,br";
  function* rowChildren(element) {
    const assigned = typeof element.assignedNodes === "function" ? element.assignedNodes() : [];
    const children = assigned.length ? assigned : (element.shadowRoot || element).childNodes;
    for (const child of children) {
      if (child.localName === "slot" && typeof child.assignedNodes === "function") yield* rowChildren(child);
      else yield child;
    }
  }
  function rowLabel(node, modals, excluded) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
    if (node.nodeType !== Node.ELEMENT_NODE || !visible(node, modals, excluded)) return "";
    if (node.matches("script,style,template") || node.ownerDocument.defaultView.getComputedStyle(node).opacity === "0") return "";
    if (!node.matches(labelParts + ",[role=cell],[role=gridcell],[role=rowheader]") || node.hasAttribute("role") && !node.matches("[role=cell],[role=gridcell],[role=rowheader],[role=none],[role=presentation]") || node.matches("label[for],[tabindex],[contenteditable]:not([contenteditable=false]),[onclick]")) return null;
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
    const rowOwner = parent.matches("td,th,[role=cell],[role=gridcell],[role=rowheader]") ? rowParent(parent) : parent;
    const structured = rowOwner?.matches(explicitRow) ? rowOwner : null;
    const paired = parent?.matches("div:not([role]),div[role=none],div[role=presentation]");
    for (const row of /* @__PURE__ */ new Set([paired ? parent : null, structured])) {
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
    const { elements, modals } = composedCandidates(doc, "iframe");
    const scopes = /* @__PURE__ */ new Map();
    const excluded = /* @__PURE__ */ new Map();
    return elements.filter((element) => visible(element, modals, excluded)).map((element) => {
      const regions = [{ role: "iframe", name: nameOf(element) || clean(element.title) }, ...ancestorRegions(element, scopes)];
      return { element, scopes: scopeNames(regions), regions, disabled: isUnavailable(element) };
    });
  };
  function discover(command, doc, outerScopes, outerRegions) {
    const scopes = /* @__PURE__ */ new Map();
    const excluded = /* @__PURE__ */ new Map();
    const { elements, modals, contentWithShadow } = composedCandidates(doc, candidates, command);
    const selection = [];
    const scope = command.scope === void 0 ? void 0 : clean(command.scope);
    const rowText = command.rowText === void 0 ? void 0 : clean(command.rowText);
    if (rowText !== void 0 && (!rowText || [...rowText].length > 500))
      fail("BAD_TARGET", "Supply 1\u2013500 characters of visible row text");
    const scopeRole = command.scopeRole;
    let truncated = false;
    for (const element of elements) {
      const role = roleOf(element);
      if (!controls.has(role) && !containers.has(role) && !readable.has(role)) continue;
      if (command.role !== void 0 && role !== command.role) continue;
      if (!visible(element, modals, excluded)) continue;
      const name = nameOf(element, contentWithShadow, role);
      if (command.name !== void 0 && name !== clean(command.name)) continue;
      const regions = ancestorRegions(element, scopes).concat(outerRegions);
      const names = scopeNames(regions, outerScopes);
      if (scope !== void 0 && !names.includes(scope)) continue;
      if (scopeRole !== void 0 && !regions.some((region) => region.role === scopeRole && (scope === void 0 || region.name === scope))) continue;
      let rowHint;
      if (rowText !== void 0 || role === "button" && !name) {
        const labels = controls.has(role) ? rowLabels(element, modals, excluded) : [];
        if (rowText !== void 0 && !labels.includes(rowText)) continue;
        rowHint = rowText ?? (labels.length === 1 ? labels[0] : void 0);
      }
      if (command.op === "snapshot" && selection.length >= snapshotLimit) {
        truncated = true;
        break;
      }
      const description = { role, name };
      if (rowHint !== void 0) description.rowText = rowHint;
      if (names.length) {
        description.scope = names[0];
        if (names.length > 1) description.scopes = names;
      }
      if (regions.length) description.scopeRoles = [...new Set(regions.map((region) => region.role))];
      selection.push({ element, description });
    }
    return { selection, truncated };
  }
  function describe(match, state) {
    const result = { ...match.description, ...state };
    if (typeof result.value === "string") result.value = result.value.slice(0, 500);
    if (typeof result.text === "string") result.text = result.text.slice(0, 500);
    return result;
  }
  function chooseOption(select, option) {
    if (isUnavailable(option)) fail("DISABLED", "The option is disabled");
    if (option.selected) return;
    option.selected = true;
    select.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function click(element, role) {
    if (!controls.has(role) || typeof element.click !== "function") fail("UNSUPPORTED", "Choose a clickable control");
    if (element instanceof element.ownerDocument.defaultView.HTMLOptionElement) {
      const select = element.closest("select");
      if (!select) fail("UNSUPPORTED", "The option does not belong to a select");
      chooseOption(select, element);
      return;
    }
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
    element.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertReplacementText" }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function focusControl(element) {
    if (typeof element.focus !== "function") fail("UNSUPPORTED", "This control does not support focus");
    element.focus({ preventScroll: true });
    for (let target = element; target; ) {
      const root = target.getRootNode();
      if (!target.isConnected || root.activeElement !== target || !element.ownerDocument.defaultView) {
        fail("FOCUS_NOT_CONFIRMED", "The requested control did not retain focus");
      }
      target = root.host || root.defaultView?.frameElement;
    }
    if (element.shadowRoot?.activeElement) fail("FOCUS_NOT_CONFIRMED", "Focus moved to a child control");
  }
  globalThis.mouseUseDom = function mouseUseDom(command, doc = document, outerScopes = [], inheritedDisabled = false, outerRegions = []) {
    if (command.origin !== void 0 && command.origin !== doc.defaultView.origin) fail("ORIGIN_CHANGED", "The tab changed sites");
    if (!["snapshot", "click", "focus", "fill", "read", "probe", "select"].includes(command.op)) fail("BAD_COMMAND", "Unknown operation");
    if (command.op !== "snapshot" && !command.role && !clean(command.name)) fail("BAD_TARGET", "Supply an observed role or name");
    const { selection, truncated } = discover(command, doc, outerScopes, outerRegions);
    if (command.op === "snapshot") return { elements: selection.map((match2) => describe(match2, roleState(match2.element, match2.description.role, false, inheritedDisabled))), truncated };
    if (!selection.length) {
      if (command.op === "probe") return { matched: false };
      fail("NOT_FOUND", "No visible matching control was found");
    }
    if (selection.length > 1) fail("AMBIGUOUS", JSON.stringify(selection.slice(0, 6).map((match2) => match2.description)));
    const match = selection[0];
    const { element, description: { role } } = match;
    if (command.op === "read" || command.op === "probe") {
      const state = roleState(element, role, true, inheritedDisabled);
      if (command.op === "read") return describe(match, state);
      if (command.text !== void 0 && state.text !== clean(command.text)) return { matched: false };
      if (command.value !== void 0 && state.value !== command.value) return { matched: false };
      return { matched: true, observed: describe(match, state) };
    }
    if (inheritedDisabled || isUnavailable(element)) fail("DISABLED", "The matching control is disabled");
    checkDeadline(command);
    if (command.op === "focus") {
      focusControl(element);
      return { ...describe(match, roleState(element, role, false, inheritedDisabled)), focused: true };
    }
    if (command.op === "click") click(element, role);
    else {
      if (typeof command.value !== "string") fail("BAD_VALUE", "Supply a string value");
      if (command.op === "fill") fill(element, command.value);
      else {
        if (!(element instanceof doc.defaultView.HTMLSelectElement)) fail("UNSUPPORTED", "For a custom list, click its control and then its named option");
        const matches = [...element.options].filter((option) => !isInaccessible(option) && clean(option.label) === clean(command.value));
        if (!matches.length) fail("OPTION_NOT_FOUND", "No option has that visible label");
        if (matches.length > 1) fail("AMBIGUOUS", "Multiple options have that label");
        checkDeadline(command);
        chooseOption(element, matches[0]);
      }
    }
    if (!element.isConnected || !doc.defaultView || doc.defaultView.document !== doc) return { ...match.description, detached: true };
    return describe(match, roleState(element, role, false, inheritedDisabled));
  };
})();

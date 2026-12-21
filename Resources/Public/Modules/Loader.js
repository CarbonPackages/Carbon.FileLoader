// Resources/Private/Assets/EventDispatcher.ts
function defaultEvent(eventName, { bubbles = true, cancelable = true, composed = true } = {}, element = document) {
  element.dispatchEvent(new Event(eventName, { bubbles, cancelable, composed }));
}

// Resources/Private/Assets/Loader.ts
var head = document.head;
var cache = /* @__PURE__ */ new Map();
var dataLoader = "data-loader";
var getBooleanData = (value) => value === void 0 || value === "false" ? false : true;
function initLoader({
  callback = () => {
  },
  callbackMode = "always",
  onScriptError,
  rootElement = document,
  markup = ""
} = {}) {
  if (markup) {
    if (!markup.includes(` ${dataLoader}`)) {
      callback();
      return;
    }
    const templateElement = document.createRange().createContextualFragment(`<template>${markup}</template>`).firstElementChild;
    rootElement = templateElement.content;
  }
  const elements = getElements(rootElement);
  if (elements.length === 0) {
    if (callbackMode === "always") {
      callback();
    }
    return;
  }
  let hasOneDebug = false;
  const entries = elements.map((element) => {
    const dataset = element.dataset;
    const useCache = !getBooleanData(dataset.noCache);
    const debug = getBooleanData(dataset.debug);
    const encodeUrls = getBooleanData(dataset.encoded);
    const css = decodeBase64Url(dataset.css, encodeUrls);
    const js = decodeBase64Url(dataset.js, encodeUrls);
    const mjs = decodeBase64Url(dataset.mjs, encodeUrls);
    const split = dataset.split || ",";
    const eventOnLoad = dataset.eventOnLoad;
    let scriptExecution = dataset.loader || false;
    if (scriptExecution !== "async" && scriptExecution !== "defer") {
      scriptExecution = false;
    }
    const styles2 = css ? LoaderMap(split, css, "css", useCache, debug) : [];
    const modules = mjs ? LoaderMap(split, mjs, "mjs", useCache, debug, scriptExecution) : [];
    const scripts2 = js ? LoaderMap(split, js, "js", useCache, debug, scriptExecution) : [];
    if (debug) {
      hasOneDebug = true;
      console.log("LOADER: element setting", { styles: styles2, modules, scripts: scripts2, eventOnLoad });
    }
    return { element, eventOnLoad, styles: styles2, scripts: [...modules, ...scripts2] };
  });
  const styles = uniqueByUrl(entries.flatMap((entry) => entry.styles));
  const scripts = uniqueByUrl(entries.flatMap((entry) => entry.scripts));
  if (hasOneDebug) {
    console.log("LOADER: all settings", { styles, scripts, entries });
  }
  const stylesReady = loadBatch(styles);
  const scriptsReady = loadBatch(scripts);
  const waitForStyles = callbackMode === "newCSS" || callbackMode === "always" && !scripts.length;
  const ready = waitForStyles ? stylesReady : scriptsReady;
  ready.then((failed) => {
    const events = /* @__PURE__ */ new Set();
    for (const entry of entries) {
      const files = waitForStyles ? entry.styles : entry.scripts;
      if (files.some(({ url }) => failed.has(url))) {
        if (!waitForStyles) {
          onScriptError?.(entry.element);
        }
        continue;
      }
      if (entry.eventOnLoad) {
        events.add(entry.eventOnLoad);
      }
    }
    events.forEach((name) => defaultEvent(name));
    callback();
  });
  return { styles, scripts };
}
async function loadBatch(items) {
  const results = await Promise.allSettled(items.map(exec));
  const failed = /* @__PURE__ */ new Set();
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      const { url } = items[index];
      failed.add(url);
      console.error("LOADER: Failed to load", url, result.reason);
    }
  });
  return failed;
}
function Loader(items) {
  return items instanceof Array ? Promise.all(items.map(exec)) : exec(items);
}
function LoaderMap(split, items, type, useCache = true, debug = false, scriptExecution = false) {
  return items.split(split).map((url) => ({ url, type, useCache, debug, scriptExecution }));
}
async function exec({ url, type, useCache, debug, scriptExecution }) {
  if (!url) {
    throw new Error("LOADER: You must provide a url to load");
  }
  const cacheEntry = cache.get(url);
  if (cacheEntry && useCache) {
    if (debug) {
      console.log("LOADER: cache hit", url);
    }
    return cacheEntry;
  } else {
    const element2 = type === "css" ? getStyleByUrl(url) : getScriptByUrl(url);
    if (element2) {
      const promise = Promise.resolve(element2);
      if (useCache) {
        cache.set(url, promise);
      }
      return promise;
    }
  }
  const element = type === "css" ? createStyle({ url }) : createScript({ url, type, scriptExecution });
  const pending = appendAndLoad(element);
  if (useCache) {
    cache.set(url, pending);
  }
  try {
    return await pending;
  } catch (error) {
    if (cache.get(url) === pending) {
      cache.delete(url);
    }
    element.remove();
    throw error;
  }
}
function appendAndLoad(element) {
  return new Promise(function(resolve, reject) {
    let done = false;
    element.onload = element.onreadystatechange = function() {
      if (!done && (!element.readyState || element.readyState === "loaded" || element.readyState === "complete")) {
        done = true;
        element.onload = element.onreadystatechange = null;
        resolve(element);
      }
    };
    element.onerror = reject;
    head.appendChild(element);
  });
}
function getScriptByUrl(url) {
  return document.querySelector(`script[src="${url}"]`);
}
function getStyleByUrl(url) {
  return document.querySelector(`link[href="${url}"]`);
}
function createStyle({ url }) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url;
  return link;
}
function createScript({
  url,
  type,
  scriptExecution
}) {
  const script = document.createElement("script");
  if (type === "mjs") {
    script.type = "module";
  }
  if (scriptExecution) {
    script[scriptExecution] = true;
  }
  script.src = url;
  return script;
}
function getElements(rootElement) {
  let elements = [...rootElement.querySelectorAll(`[${dataLoader}]`)];
  const templates = [...rootElement.querySelectorAll("template")];
  templates.forEach((template) => {
    elements = [...elements, ...template.content.querySelectorAll(`[${dataLoader}]`)];
  });
  return elements;
}
function uniqueByUrl(items) {
  const urls = /* @__PURE__ */ new Set();
  return items.filter(({ url }) => {
    if (urls.has(url)) {
      return false;
    }
    urls.add(url);
    return true;
  });
}
function decodeBase64Url(url, encodeUrls) {
  if (!url) {
    return null;
  }
  if (!encodeUrls) {
    return url;
  }
  const length = url.length;
  const m = length % 4;
  url = url.replace(/-/g, "+").replace(/_/g, "/").padEnd(length + (m === 0 ? 0 : 4 - m), "=");
  return window.atob(url);
}
export {
  Loader,
  LoaderMap,
  initLoader as default,
  initLoader
};

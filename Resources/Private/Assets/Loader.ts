import { defaultEvent } from './EventDispatcher';

interface initLoaderOptions {
    callback?: Function;
    callbackMode?: 'always' | 'newJS' | 'newCSS';
    onScriptError?: (element: Element) => void;
    rootElement?: HTMLElement | Document | DocumentFragment | HTMLTemplateElement;
    markup?: string;
}

interface LoadOptions {
    url: string;
    type: 'js' | 'css' | 'mjs';
    scriptExecution: 'async' | 'defer' | false;
    useCache: boolean;
    debug: boolean;
}

const head = document.head;
const cache = new Map<string, Promise<Element>>();

const dataLoader = 'data-loader';

const getBooleanData = (value: any) => (value === undefined || value === 'false' ? false : true);

function initLoader({
    callback = () => {},
    callbackMode = 'always',
    onScriptError,
    rootElement = document,
    markup = '',
}: initLoaderOptions = {}) {
    // If markup is provided, use it to create a new rootElement
    if (markup) {
        // Early chek if markup contains data-loader
        if (!markup.includes(` ${dataLoader}`)) {
            callback();
            return;
        }
        // createContextualFragment just interprets table fragments as text nodes unless they're wrapped with a template.
        const templateElement = document.createRange().createContextualFragment(`<template>${markup}</template>`)
            .firstElementChild as HTMLTemplateElement;
        rootElement = templateElement.content;
    }

    const elements = getElements(rootElement);

    // Early check if there are no elements with data-loader
    if (elements.length === 0) {
        if (callbackMode === 'always') {
            callback();
        }
        return;
    }

    let hasOneDebug = false;
    const entries = elements.map((element) => {
        const dataset = (element as HTMLElement).dataset;
        const useCache = !getBooleanData(dataset.noCache);
        const debug = getBooleanData(dataset.debug);
        const encodeUrls = getBooleanData(dataset.encoded);
        const css = decodeBase64Url(dataset.css, encodeUrls);
        const js = decodeBase64Url(dataset.js, encodeUrls);
        const mjs = decodeBase64Url(dataset.mjs, encodeUrls);
        const split = dataset.split || ',';
        const eventOnLoad = dataset.eventOnLoad;
        let scriptExecution = dataset.loader || false;
        if (scriptExecution !== 'async' && scriptExecution !== 'defer') {
            scriptExecution = false;
        }
        const styles = css ? LoaderMap(split, css, 'css', useCache, debug) : [];
        const modules = mjs ? LoaderMap(split, mjs, 'mjs', useCache, debug, scriptExecution) : [];
        const scripts = js ? LoaderMap(split, js, 'js', useCache, debug, scriptExecution) : [];

        if (debug) {
            hasOneDebug = true;
            console.log('LOADER: element setting', { styles, modules, scripts, eventOnLoad });
        }
        return { element, eventOnLoad, styles, scripts: [...modules, ...scripts] };
    });

    const styles = uniqueByUrl(entries.flatMap((entry) => entry.styles));
    const scripts = uniqueByUrl(entries.flatMap((entry) => entry.scripts));

    if (hasOneDebug) {
        console.log('LOADER: all settings', { styles, scripts, entries });
    }

    // Load both groups in parallel, but let only one of them trigger the callback.
    const stylesReady = loadBatch(styles);
    const scriptsReady = loadBatch(scripts);
    const waitForStyles = callbackMode === 'newCSS' || (callbackMode === 'always' && !scripts.length);
    const ready = waitForStyles ? stylesReady : scriptsReady;
    ready.then((failed) => {
        const events = new Set<string>();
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

// Wait for every dependency, even if an earlier one failed. Direct Loader calls still reject.
async function loadBatch(items: LoadOptions[]) {
    const results = await Promise.allSettled(items.map(exec));
    const failed = new Set<string>();
    results.forEach((result, index) => {
        if (result.status === 'rejected') {
            const { url } = items[index];
            failed.add(url);
            console.error('LOADER: Failed to load', url, result.reason);
        }
    });
    return failed;
}

function Loader(items: LoadOptions | LoadOptions[]) {
    return items instanceof Array ? Promise.all(items.map(exec)) : exec(items);
}

function LoaderMap(
    split: string,
    items: string,
    type: 'js' | 'css' | 'mjs',
    useCache: boolean = true,
    debug: boolean = false,
    scriptExecution: 'async' | 'defer' | false = false,
) {
    return items.split(split).map((url) => ({ url, type, useCache, debug, scriptExecution }));
}

async function exec({ url, type, useCache, debug, scriptExecution }: LoadOptions) {
    if (!url) {
        throw new Error('LOADER: You must provide a url to load');
    }

    const cacheEntry = cache.get(url);

    if (cacheEntry && useCache) {
        if (debug) {
            console.log('LOADER: cache hit', url);
        }
        return cacheEntry;
    } else {
        const element = type === 'css' ? getStyleByUrl(url) : getScriptByUrl(url);

        if (element) {
            const promise = Promise.resolve(element);
            if (useCache) {
                cache.set(url, promise);
            }
            return promise;
        }
    }

    const element = type === 'css' ? createStyle({ url }) : createScript({ url, type, scriptExecution });
    const pending = appendAndLoad(element);

    if (useCache) {
        cache.set(url, pending);
    }

    try {
        return await pending;
    } catch (error) {
        // A failed tag must not look like a successful load on a subsequent request.
        if (cache.get(url) === pending) {
            cache.delete(url);
        }
        element.remove();
        throw error;
    }
}

function appendAndLoad(element: HTMLElement & { readyState?: string; onreadystatechange?: (() => void) | null }) {
    return new Promise<Element>(function (resolve, reject) {
        // Handle loading
        let done = false;

        // Attach handlers for all browsers.
        //
        // References:
        // http://stackoverflow.com/questions/4845762/onload-handler-for-script-tag-in-internet-explorer
        // http://stevesouders.com/efws/script-onload.php
        // https://www.html5rocks.com/en/tutorials/speed/script-loading/
        //
        element.onload = element.onreadystatechange = function () {
            if (
                !done &&
                (!element.readyState || element.readyState === 'loaded' || element.readyState === 'complete')
            ) {
                done = true;
                element.onload = element.onreadystatechange = null;
                resolve(element);
            }
        };

        element.onerror = reject;

        head.appendChild(element);
    });
}

function getScriptByUrl(url: string) {
    return document.querySelector(`script[src="${url}"]`);
}

function getStyleByUrl(url: string) {
    return document.querySelector(`link[href="${url}"]`);
}

function createStyle({ url }: { url: string }) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = url;

    return link;
}

function createScript({
    url,
    type,
    scriptExecution,
}: {
    url: string;
    type: 'js' | 'mjs';
    scriptExecution: 'async' | 'defer' | false;
}) {
    const script = document.createElement('script');
    if (type === 'mjs') {
        script.type = 'module';
    }
    if (scriptExecution) {
        script[scriptExecution] = true;
    }
    script.src = url;

    return script;
}

interface ElementQueryResult {
    elements: Element[];
    templates: HTMLTemplateElement[];
}

function getElements(rootElement: HTMLElement | Document | DocumentFragment | HTMLTemplateElement): Element[] {
    let elements: Element[] = [...rootElement.querySelectorAll(`[${dataLoader}]`)];
    // Get all template elements
    const templates: HTMLTemplateElement[] = [...rootElement.querySelectorAll('template')];
    // Get all elements inside templates
    templates.forEach((template: HTMLTemplateElement) => {
        elements = [...elements, ...template.content.querySelectorAll(`[${dataLoader}]`)];
    });
    return elements;
}

function uniqueByUrl(items: LoadOptions[]) {
    const urls = new Set<string>();
    return items.filter(({ url }) => {
        if (urls.has(url)) {
            return false;
        }
        urls.add(url);
        return true;
    });
}

function decodeBase64Url(url: string | undefined | null, encodeUrls: boolean): string | null {
    if (!url) {
        return null;
    }
    if (!encodeUrls) {
        return url;
    }
    const length = url.length;
    const m = length % 4;
    url = url
        .replace(/-/g, '+')
        .replace(/_/g, '/')
        .padEnd(length + (m === 0 ? 0 : 4 - m), '=');
    return window.atob(url);
}

export { Loader, LoaderMap, initLoader as default, initLoader };
export type { LoadOptions, initLoaderOptions };

import { JSDOM } from 'jsdom';

let installed = false;

/**
 * 为 Node 测试环境注入 browser 全局（DOMParser、HTMLElement 等），供 source-extension 使用。
 */
export function installDomShim() {
  if (installed) {
    return;
  }
  installed = true;

  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'https://localhost/',
    pretendToBeVisual: true,
  });
  const { window } = dom;

  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.DOMParser = window.DOMParser;
  globalThis.HTMLElement = window.HTMLElement;
  globalThis.HTMLAnchorElement = window.HTMLAnchorElement;
  globalThis.Element = window.Element;
  globalThis.Node = window.Node;
  globalThis.Text = window.Text;
  globalThis.DocumentFragment = window.DocumentFragment;
  globalThis.Event = window.Event;
  globalThis.CustomEvent = window.CustomEvent;
  globalThis.MutationObserver = window.MutationObserver;
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  globalThis.NodeFilter = window.NodeFilter;
  globalThis.XPathResult = window.XPathResult;

  if (typeof globalThis.fetch !== 'function' && typeof window.fetch === 'function') {
    globalThis.fetch = window.fetch.bind(window);
  }
}

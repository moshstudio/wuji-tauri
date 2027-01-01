/**
 * @param {string} url
 */
export async function fetchWebview(url) {
  throw new Error(
    `fetchWebview is not available in Node test runner (url=${url})`,
  );
}

export async function ping() {
  return null;
}
